/** 덱의 이력은 서버 없이 커밋에서 읽는다. 되살리기는 실험의 파일만 바꾸고, 커밋은 자동 저장이나 hub save가 한다. */
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { requestCheckout } from './command-checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { cell, line, openWork, readOptions, segmentName, time, usage, type ConnectHub, type SceneList } from './command-line.server.ts';
import { readWholeDeck } from './committed-files.server.ts';
import { placeDeckFolder, readDeckFile, replaceDeckFile } from './deck-file.server.ts';
import { deckSaves, placeOf, textsOf, type Place } from './deck-history.server.ts';
import { withDeckId } from './deck-names.server.ts';
import { DECK_ACTIONS, versionPage, type DeckDifference, type DeckSave, type DeckVersionJson, type VersionKind } from './deck-history.wire.ts';
import type { LibraryFile } from './ports.ts';
import { removedDecks } from './removed-decks.server.ts';
import { decode } from './write-request.server.ts';

type Issue = { rule: string; path: string; message: string };
/** 덱의 해석과 견줌은 편집 슬라이스가, 매체 참조는 덱 목록이 맡는다. */
export type DeckPorts = {
	difference(before: string | null, after: string): DeckDifference | null;
	differenceLines(found: DeckDifference, name: (id: string) => string): { settings: string };
	segmentTitle(segment: { scene: string; props: Record<string, unknown> }, meta: undefined): string;
	openDeckText(file: { id: string; text: string }, scenes: SceneList):
		{ ok: true; deck: { theme: string; segments: { scene: string }[] }; warnings: Issue[] } | { ok: false; errors: Issue[]; unsupported?: true };
	mediaHashes(files: readonly LibraryFile[]): string[];
	/** 허브가 가진 테마의 폴더다. */
	hubThemes: string;
};

const HISTORY = [
	'사용법: hub deck history [<덱>] [--more <커밋>] [--json]',
	'  덱을 적지 않으면 라이브에서 지운 덱을 보입니다.',
	'  --more   앞에서 본 마지막 판의 커밋을 적으면 그보다 앞의 판을 보입니다.',
	'종료 코드 · 0 읽었습니다 · 1 읽지 못했습니다 · 2 쓰는 법이 틀렸습니다'
].join('\n');
const RESTORE = [
	'사용법: hub deck restore <덱> <커밋>',
	'  커밋은 hub deck history에 나온 앞자리만 적어도 됩니다. 있는 덱은 deck.json만, 지운 덱은 폴더째 되살립니다.',
	'종료 코드 · 0 되살렸습니다 · 1 되살리지 못했습니다 · 2 쓰는 법이 틀렸습니다'
].join('\n');

const KINDS: Record<VersionKind, string> = {
	...DECK_ACTIONS, restore: '이력에서 되돌리기', files: '파일 저장', merge: '합치기', other: '다른 커밋'
};
const SHOWN = 5;
const isCommit = (text: string) => /^[0-9a-f]{4,64}$/.test(text);
const short = (commit: string) => commit.slice(0, 12);
const isTable = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function rowsOf(text: string | null): unknown[] {
	try {
		const deck: unknown = text === null ? null : JSON.parse(text);
		return isTable(deck) && Array.isArray(deck.segments) ? deck.segments : [];
	} catch {
		return [];
	}
}

/** 뺀 구간은 앞 판의 번호로 부른다. */
function namer(before: string | null, after: string, title: DeckPorts['segmentTitle']) {
	const names = new Map<string, string>();
	for (const text of [after, before]) {
		for (const [at, row] of rowsOf(text).entries()) {
			if (!isTable(row) || typeof row.id !== 'string' || names.has(row.id)) continue;
			const name = title({ scene: String(row.scene), props: isTable(row.props) ? row.props : {} }, undefined);
			names.set(row.id, segmentName(at + 1, name, row.id));
		}
	}
	return (id: string) => names.get(id) ?? id;
}

function changesOf({ tag, kind, count, difference }: DeckVersionJson, name: (id: string) => string, ports: DeckPorts): string[] {
	const words = [KINDS[kind] + (count > 1 ? ` ${count}회` : '')];
	// 덱이 없는 판의 태그는 빈 글이다.
	if (!difference) return kind === 'delete' ? words : [...words, tag === '' ? '덱을 지움' : '앞 판과 견줄 수 없음'];
	const takes = (look: boolean) => (difference.takes ?? []).filter((row) => row.look === look).map(({ id }) => id);
	const same = takes(false);
	const found = [
		['고침', difference.changed.filter((id) => !same.includes(id))], ['버전 바뀜', takes(true)], ['버전 바뀜(보이는 모습은 그대로)', same],
		['더함', difference.added], ['뺌', difference.removed], ['옮김', difference.moved]
	] as const;
	for (const [word, ids] of found) {
		if (!ids.length) continue;
		words.push(`${word} ${ids.slice(0, SHOWN).map(name).join(', ')}${ids.length > SHOWN ? ` 외 ${ids.length - SHOWN}개` : ''}`);
	}
	const { settings } = ports.differenceLines({ added: [], removed: [], changed: [], moved: [], settings: difference.settings }, name);
	if (settings) words.push(settings);
	return words.length > 1 ? words : [...words, '달라진 구간 없음'];
}

/** 앞자리로 이 덱을 바꾼 커밋 하나를 찾는다. 없으면 null이다. */
export function saveNamed<Save extends { commit: string }>(saves: readonly Save[], prefix: string): Save | null {
	const [found, ...others] = saves.filter(({ commit }) => commit.startsWith(prefix));
	if (others.length) throw new Error(`${prefix}로 시작하는 커밋이 ${others.length + 1}개입니다. 더 길게 적으세요.`);
	return found ?? null;
}

/** 되살리는 데 쓰는 덱 이력의 칸이다. kept는 마지막 삭제가 지우기 전의 판을 가진 부모다. */
type Version = Pick<DeckSave, 'commit' | 'before' | 'after' | 'former'> & { kept?: string };

/** 덱을 지운 커밋에서 지우기 전의 판을 가진 부모다. 합치기는 첫 부모가 먼저 지웠을 수 있다. */
async function keptIn(root: string, { commit, before, former: id, kept }: Version & { former: string }): Promise<string | null> {
	if (kept !== undefined) return kept;
	const [, ...parents] = (await gitText(root, ['rev-list', '--parents', '--no-walk', commit])).split(' ');
	for (const parent of parents) {
		const [, , oid] = (await gitText(root, ['ls-tree', parent, '--', `decks/${id}/deck.json`])).split(/\s+/);
		if (oid !== undefined && oid === before) return parent;
	}
	return null;
}

const outside = (id: string, commit: string) => new Error(`${commit}은 ${id} 덱의 이력에 없는 커밋입니다. ` +
	`다른 덱이나 다른 실험의 커밋이거나 없는 커밋입니다. hub deck history ${id}에서 고르세요.`);

/** 라이브가 앞섰는지 보려고 실험에서도 main을 읽는다. */
const liveOf = async (root: string): Promise<Place> => ({ root, head: await gitText(root, ['rev-parse', '--verify', 'refs/heads/main^{commit}']) });

/** 라이브의 이력에 있었지만 지금은 없는 덱을 지운 때의 새것부터 준다. */
async function deletedDecks(root: string) {
	const { removed, shallow } = await removedDecks(await liveOf(root));
	const texts = await textsOf(root, [...new Set(removed.map(({ before }) => before))]);
	return { shallow, deleted: removed.map(({ id, commit, at, before }) => ({ deck: id, commit, at, segments: rowsOf(texts.get(before)?.text ?? null).length })) };
}

/**
 * 되살릴 판을 찾는다. 노트나 요청의 편집만 버리며 덱을 없앤 합치기는 덱 파일의 이력에 없어서 지운 덱의 목록에서 더한다. 한쪽에서 먼저 찾고
 * 그치면 앞자리가 겹치는 다른 쪽의 커밋을 모른 채 되살린다.
 */
async function versionNamed(place: Place, id: string, prefix: string): Promise<Version | null> {
	const [saves, { removed }] = await Promise.all([deckSaves(place, id), removedDecks(place)]);
	// 같은 덱 파일을 가진 부모가 둘이어도 버린 노트를 가진 쪽을 고르도록, 마지막 삭제는 목록이 정한 부모를 쓴다.
	const last = removed.find((one) => one.id === id);
	const known = saves.map((save) => save.commit === last?.commit ? { ...save, kept: last.kept } : save);
	return saveNamed<Version>(!last || saves.some(({ commit }) => commit === last.commit) ? known : [...known, { ...last, after: null }], prefix);
}

export async function deckHistory(args: string[], cwd: string, env: NodeJS.ProcessEnv, ports: DeckPorts): Promise<number> {
	const read = readOptions(args, { more: { type: 'string' }, json: { type: 'boolean' } });
	if (read?.values.help) return usage(HISTORY, true);
	const [id, ...rest] = read?.positionals ?? [];
	const { more, json } = read?.values ?? {};
	if (!read || rest.length || (id === undefined ? more !== undefined : !validDeckId(id)) || (more !== undefined && !isCommit(more))) return usage(HISTORY);
	const here = await requestCheckout(cwd, env).catch(() => null);
	if (!here) throw new Error('라이브나 실험의 작업 사본에서 실행하세요.');
	if (id === undefined) {
		const { deleted, shallow } = await deletedDecks(here.root);
		if (json) console.log(JSON.stringify({ deleted, shallow }));
		else if (!deleted.length) console.log('라이브에서 지운 덱이 없습니다.');
		else for (const { commit, at, deck, segments } of deleted) console.log(line(short(commit), time(at), deck, `구간 ${segments}개`));
		if (shallow && !json) console.log('이 기기에는 예전 저장 기록이 일부만 있어, 더 오래전에 지운 덱은 보이지 않을 수 있습니다.');
		return 0;
	}
	const place = await placeOf(here.root);
	const saves = place ? await deckSaves(place, id) : [];
	if (!saves.length) throw new Error(`이 작업 공간의 이력에 ${id} 덱이 없습니다. 덱 id를 확인하세요.`);
	const before = more === undefined ? null : saveNamed(saves, more);
	if (more !== undefined && !before) throw outside(id, more);
	const names = new Map<DeckDifference, (id: string) => string>();
	const page = await versionPage(saves, before?.commit, (wanted) => textsOf(here.root, wanted), (old, now) => {
		const found = ports.difference(old, now);
		if (found) names.set(found, namer(old, now, ports.segmentTitle));
		return found;
	});
	if (json) {
		console.log(JSON.stringify({ deck: id, ...page }));
		return 0;
	}
	for (const version of page?.versions ?? []) {
		const name = (version.difference && names.get(version.difference)) ?? ((segment: string) => segment);
		console.log(line(short(version.commit), time(version.at), ...changesOf(version, name, ports), ...(version.by ? ['저장한 사람 ' + version.by] : [])));
	}
	if (page?.more) console.log(line('앞의 판이 더 있습니다', `hub deck history ${id} --more ${short(page.more)}`));
	return 0;
}

export async function deckRestore(args: string[], cwd: string, env: NodeJS.ProcessEnv, connect: ConnectHub, ports: DeckPorts): Promise<number> {
	const read = readOptions(args, {});
	if (read?.values.help) return usage(RESTORE, true);
	const [id, prefix, ...rest] = read?.positionals ?? [];
	if (!read || rest.length || id === undefined || prefix === undefined || !validDeckId(id) || !isCommit(prefix)) return usage(RESTORE);
	const { site, scenes } = await openWork(cwd, env, connect(read.values.server).ask);
	const { root } = site;
	const place = await placeOf(root);
	const save = place && await versionNamed(place, id, prefix);
	if (!save) {
		const ahead = await versionNamed(await liveOf(root), id, prefix);
		if (!ahead) throw outside(id, prefix);
		throw new Error(`${short(ahead.commit)} 커밋은 라이브에 있고 이 실험에는 아직 없습니다. hub catchup으로 라이브를 먼저 합친 뒤 다시 실행하세요.`);
	}
	// 이름을 바꾸기 전의 판은 그때의 폴더에서 읽어 지금 이름으로 놓는다.
	const former = save.former ?? id;
	const commit = save.after === null ? await keptIn(root, { ...save, former }) : save.commit;
	const files = (commit === null ? [] : await readWholeDeck(site, commit, former)).map((file) => former === id ? file : {
		...file, path: `decks/${id}` + file.path.slice(`decks/${former}`.length),
		bytes: file.path === `decks/${former}/deck.json` ? Buffer.from(withDeckId(Buffer.from(file.bytes).toString('utf8'), id)) : file.bytes
	});
	const deck = files.find(({ path }) => path === `decks/${id}/deck.json`);
	if (!deck) throw new Error(`${short(save.commit)} 커밋과 그 부모에 ${id} 덱이 없습니다. hub deck history ${id}에서 다른 판을 고르세요.`);

	const text = decode(Buffer.from(deck.bytes));
	const opened = text === null ? null : ports.openDeckText({ id, text }, scenes);
	if (!opened?.ok) {
		const [first, ...others] = opened?.errors ?? [];
		const why = first ? cell(`${first.path} ${first.message}`).trim() + (others.length ? ` 외 ${others.length}건` : '') : 'UTF-8 글이 아닙니다.';
		throw new Error(`${short(save.commit)} 판은 지금 형식으로 읽을 수 없습니다. ${why}`);
	}
	const lacks: string[] = [];
	const { theme, segments } = opened.deck;
	if (![join(root, 'themes'), ports.hubThemes].some((folder) => existsSync(join(folder, theme, 'theme.css')))) lacks.push(`${theme} 테마가 없습니다.`);
	const media = ports.mediaHashes([deck]).filter((hash) =>
		!lstatSync(join(root, 'media/meta', hash.slice(0, 2), hash + '.json'), { throwIfNoEntry: false })?.isFile());
	if (media.length) lacks.push(`등록되지 않은 매체가 ${media.length}개 있습니다. ${media.join(', ')}`);
	if (lacks.length) throw new Error(`${id} 덱을 되살리지 않았습니다. ${lacks.join(' ')}`);

	const now = readDeckFile(site, id);
	if (now?.equals(deck.bytes)) {
		console.log(line(id, `이미 ${short(save.commit)} 판과 같습니다.`));
		return 0;
	}
	// 고치던 파일은 되돌릴 수 있어도 이 허브가 모르는 항목을 지우지는 않는다.
	if (now) {
		const current = ports.openDeckText({ id, text: now.toString('utf8') }, scenes);
		if (!current.ok && (current.unsupported || current.errors.some(({ rule }) => rule === 'deck-version-newer'))) {
			throw new Error(`${id} 덱에 지원하지 않는 항목이 있습니다. 허브를 업데이트한 뒤 다시 여세요.`);
		}
	}
	const version = short(save.commit) + (save.after === null ? ' 커밋이 지우기 바로 앞의 판으로' : ' 판으로');
	if (now) replaceDeckFile(site, id, now, deck.bytes);
	else placeDeckFolder(site, id, files);
	console.log(line(id, ...(now ? [version + ' 되돌림', 'deck.json만 바꿈'] : [version + ' 되살림', `파일 ${files.length}개`])));
	for (const { rule, path } of opened.warnings) {
		const at = Number(/^\/segments\/(\d+)\/(?!takes\/)/.exec(path)?.[1]);
		const scene = segments[at]?.scene;
		if (scene !== undefined && rule === 'unknown-scene') console.log(line(id, `${at + 1}번 구간의 ${scene} 장면 선언이 없습니다.`));
		if (scene !== undefined && rule === 'scene-version-newer') console.log(line(id, `${at + 1}번 구간이 ${scene} 장면의 더 새로운 판을 씁니다.`));
	}
	return 0;
}
