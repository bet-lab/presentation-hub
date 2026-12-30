/** 라이브와, 실험을 합친 결과를 견준다. 객체만 읽으므로 쓰기 차례 밖에서 돌아도 되고, 저장과 겹쳐도 같은 답이 나온다. */
import { createHash } from 'node:crypto';
import { readBlobs, sizedBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { deckChange, mismatched, reviewPicture, sourceScene, type DeckChange } from './experiment-changes.wire.ts';
import { mergeCommits } from './land-merge.server.ts';
import type { ReviewDeck, ReviewPorts } from './ports.ts';
import { decode } from './write-request.server.ts';

type File = { mode: string; oid: string };
type Change = { before: File | null; after: File | null };
type Commits = { live: string; head: string };
export type Comparison = {
	base: string;
	decks: DeckChange[];
	outside: string[];
	/** 덱에 연결된 장면과 매체까지 포함한 전체 변경 경로다. */
	files: string[];
	/** 자동으로 합칠 수 없을 때 까닭이 된 파일이다. 합칠 수 있거나 합쳐 보지 않았으면 null이다. */
	conflict: string[] | null;
};

/** 이보다 큰 덱 파일은 읽지 않는다. 화면에서 저장할 수 있는 덱은 이것의 16분의 1이다. */
const DECK_LIMIT = 8 * 1024 * 1024;
const deckFile = (id: string) => 'decks/' + id + '/deck.json';
const deckId = (path: string) => /^decks\/([^/]+)\/deck\.json$/.exec(path)?.[1];
const sameFile = (a: File | null, b: File | null) => a?.oid === b?.oid && a?.mode === b?.mode;

/** 링크와 서브모듈도 이름과 모드로만 견준다. 덱으로 읽는 것은 일반 파일뿐이다. */
const regular = (file: File | null) => file && (file.mode === '100644' || file.mode === '100755') ? file : null;

/** 이름은 견주고 보이기만 하고 파일을 여는 데 쓰지 않는다. UTF-8이 아닌 이름이 있어도 멈추지 않는다. */
const lines = (output: Buffer) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(output).split('\0').slice(0, -1);

export async function changesOf(root: string, from: string, to: string): Promise<Map<string, Change>> {
	const output = lines(await gitBytes(root, ['diff-tree', '-r', '--raw', '--no-abbrev', '--no-renames', '-z', from, to]));
	const changes = new Map<string, Change>();
	for (let i = 0; i < output.length; i += 2) {
		const [mode, nextMode, oid, next] = output[i].slice(1).split(' ');
		const file = (mode: string, oid: string) => mode === '000000' ? null : { mode, oid };
		changes.set(output[i + 1], { before: file(mode, oid), after: file(nextMode, next) });
	}
	return changes;
}

/** 장면이나 테마가 바뀌면 덱 파일이 그대로인 덱에도 닿는다. */
export async function deckFiles(root: string, commit: string, only: string[]): Promise<Map<string, File>> {
	const files = new Map<string, File>();
	for (const line of lines(await gitBytes(root, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', ...only]))) {
		const tab = line.indexOf('\t');
		const [mode, , oid] = line.slice(0, tab).split(' ');
		const id = deckId(line.slice(tab + 1));
		if (id) files.set(id, { mode, oid });
	}
	return files;
}

/** 두 커밋이 함께 가진 커밋 가운데 가장 나중 것들이다. 이력이 엇갈렸으면 여럿이고, 이어지지 않으면 없다. */
export async function commonCommits(root: string, one: string, other: string): Promise<string[]> {
	try {
		return (await gitText(root, ['merge-base', '--all', one, other])).split('\n');
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
		return [];
	}
}

/** 이력이 이어지지 않으면 아무 파일도 없는 트리를 조상으로 본다. */
async function related(root: string, { live, head }: Commits) {
	const [base] = await commonCommits(root, live, head);
	return { base: base ?? await gitText(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }), joined: base !== undefined };
}

/** 이력이 이어지지 않으면 빈 트리의 이름이다. */
export const ancestorOf = async (root: string, commits: Commits) => (await related(root, commits)).base;

/** 덱 파일의 글. 같은 원문은 한 번만 읽는다. 일반 파일이 아니거나 너무 크거나 UTF-8이 아니면 null이다. */
export async function deckTexts(root: string, files: readonly (File | null)[]): Promise<(file: File | null) => string | null> {
	const names = [...new Set(files.flatMap((file) => regular(file)?.oid ?? []))];
	const texts = new Map<string, string | null>();
	const small = (await sizedBlobs(root, names)).filter(({ size }) => size <= DECK_LIMIT);
	for await (const batch of readBlobs(root, small)) {
		for (const [{ oid }, bytes] of batch) texts.set(oid, decode(bytes));
	}
	return (file) => regular(file) && file ? texts.get(file.oid) ?? null : null;
}

/** 같은 원문은 한 번만 푼다. 읽을 수 없는 덱 하나가 다른 덱을 막지 않는다. */
async function openDecks(root: string, files: readonly (File | null)[], ports: Pick<ReviewPorts, 'deck'>) {
	const text = await deckTexts(root, files);
	const decks = new Map<string, ReviewDeck | null>();
	const deck = (file: File | null, id: string): ReviewDeck | null => {
		const source = text(file);
		if (source === null || !file) return null;
		const key = id + ' ' + file.oid;
		const deck = decks.has(key) ? decks.get(key) ?? null : ports.deck(source, id);
		decks.set(key, deck);
		return deck;
	};
	return { text, deck };
}

/** 한 커밋에서 고른 덱을 읽는다. 없거나 읽을 수 없는 덱은 빠진다. */
export async function decksAt(root: string, commit: string, ids: readonly string[], ports: Pick<ReviewPorts, 'deck'>) {
	const files = await deckFiles(root, commit, ids.map(deckFile));
	const opened = await openDecks(root, [...files.values()], ports);
	return new Map([...files].flatMap(([id, file]) => {
		const deck = opened.deck(file, id);
		return deck ? [[id, { deck, text: opened.text(file) ?? '' }] as const] : [];
	}));
}

/** 어느 장면이 쓰는지 모르는 경로는 null이고, 그때는 장면의 폴더로만 가린다. */
export type SceneUse = (paths: readonly string[]) => Promise<(string[] | null)[]>;

/** 매체의 메타와 관계는 그 원본을 쓰는 덱과 이어진다. */
const mediaHash = (path: string) => /^media\/(?:derived|(?:meta|objects)\/[0-9a-f]{2})\/([0-9a-f]{64})/.exec(path)?.[1];

const themeOf = (path: string) => /^themes\/([^/]+)\//.exec(path)?.slice(1) ?? [];

/** 구간의 그림을 정하는 파일이다. */
const drawn = (path: string) => !!deckId(path) || /^(?:scenes|themes)\//.test(path);

/** 줄로 합쳐 보고, 그 커밋에서 바뀐 파일과 반영이 어긋났다고 거절할 덱을 읽는다. 합칠 수 없으면 충돌한 파일의 이름이다. */
async function tryMerge(root: string, base: string, { live, head }: Commits) {
	const merged = await mergeCommits({ root, ours: live, theirs: head, decks: 'lines' });
	if (merged.commit !== null) return { changes: await changesOf(root, base, merged.commit), strays: merged.strays ?? [] };
	return merged.problem === 'merge' ? merged.paths : [];
}

/** 결과가 서로 다른 경로다. 한쪽에만 있는 경로는 다른 쪽에서 조상의 파일 그대로다. */
const differing = (a: Map<string, Change>, b: Map<string, Change>) => [...new Set([...a.keys(), ...b.keys()])].filter((path) => {
	const [one, other] = [a.get(path), b.get(path)];
	return !one || !other || !sameFile(one.after, other.after);
});

/**
 * trial이면 반영과 같은 방법으로 합쳐 본다. 한쪽만 나아갔으면 그쪽이 곧 합친 결과라 합쳐 보지 않아도 안다.
 * 합친 결과를 모르면 조상에서 실험으로 바뀐 것을 싣는다. 그때는 다른 까닭이 이미 합치기를 막는다.
 */
export async function compareCommits(
	root: string, commits: Commits, ports: ReviewPorts, { use, trial }: { use: SceneUse; trial: boolean }
): Promise<Comparison> {
	const { base, joined } = await related(root, commits);
	const forked = base !== commits.live && base !== commits.head;
	const [ours, theirs, tried] = await Promise.all([
		changesOf(root, base, commits.head), changesOf(root, base, commits.live), trial && forked ? tryMerge(root, base, commits) : null
	]);
	const failed = Array.isArray(tried);
	const merged = failed ? null : tried?.changes ?? (base === commits.live ? ours : base === commits.head ? theirs : null);
	const judged = new Map(failed ? [] : tried?.strays.map(({ path, segments }) => [path, segments]));
	const split = differing(ours, theirs);
	/** 합치면 라이브에서 달라지는 경로와 실험에서 달라지는 경로다. */
	const [changed, lacking] = merged
		? [differing(theirs, merged), differing(ours, merged)]
		: [ours, theirs].map((side) => split.filter((path) => side.has(path)));
	const both = new Set(lacking);
	const mixed = new Set(merged ? changed.filter((path) => both.has(path)) : []);
	// 이름을 바꾼 파일에는 Git이 다른 쪽의 변경을 이어 붙인다. 한쪽만 바꾼 파일인데 합치면 어느 쪽과도 다르다.
	const broken = new Set(failed ? tried : [
		...[...mixed].filter((path) => drawn(path) && !(ours.has(path) && theirs.has(path))),
		...[...judged].flatMap(([path, segments]) => segments.length ? [] : [path])
	]);

	const sources = [...new Set([...changed, ...lacking])].filter((path) => path.startsWith('scenes/'));
	const owners = await use(sources);
	const scenes = new Map(sources.map((path, i) => [path, owners[i] ?? [path.split('/')[1]]]));
	const reach = (find: (path: string) => readonly string[]) => ({ now: new Set(changed.flatMap(find)), next: new Set(lacking.flatMap(find)) });
	const touched = { scenes: reach((path) => scenes.get(path) ?? []), themes: reach(themeOf) };
	const all = touched.scenes.now.size || touched.themes.now.size ? await deckFiles(root, commits.head, ['decks']) : new Map<string, File>();
	const ids = new Set([...all.keys(), ...[...changed, ...split.filter((path) => ours.has(path))].flatMap((path) => deckId(path) ?? [])]);
	const sides = [...ids].sort().map((id) => {
		const [own, other, made] = [ours, theirs, merged].map((side) => side?.get(deckFile(id)));
		const change = own ?? other ?? made;
		const before = change ? change.before : all.get(id) ?? null;
		const [next, now, result] = [own, other, made].map((change) => change ? change.after : before);
		return { id, base: before, now, next, merged: result };
	});

	const opened = await openDecks(root, sides.flatMap(({ base, now, next, merged }) => [base, now, next, merged]), ports);
	const decks: DeckChange[] = [];
	const reached = { scenes: new Set<string>(), themes: new Set<string>() };
	const texts: string[] = [];
	for (const { id, ...files } of sides) {
		const path = deckFile(id);
		const [base, now, next, made] = [files.base, files.now, files.next, files.merged].map((file) => opened.deck(file, id));
		// 어느 쪽과도 다른 덱을 읽을 수 없으면 무엇이 나올지 모른다.
		if (files.merged && !made && mixed.has(path)) broken.add(path);
		const known = !!merged && !broken.has(path);
		const deck = {
			id, base, now, next, merged: known ? made : undefined,
			files: { base: files.base !== null, now: files.now !== null, next: files.next !== null }
		};
		const unreadable = files.next !== null && !next;
		if (unreadable) {
			// 라이브가 달라지는데 실험의 화면을 보일 수 없다.
			if (known && made && deckChange({ ...deck, next: made }, touched, ports.difference)) broken.add(path);
			else if (!changed.includes(path)) continue;
		}
		// 쓰지 않는 버전만 엇갈린 구간은 보이는 모습이 라이브 그대로라 mismatched가 고르지 않는다. 반영이 거절할 것이므로 함께 막는다.
		const stray = known && !unreadable ? mismatched(deck, made).union(new Set(judged.get(path))) : new Set<string>();
		const found = deckChange(deck, touched, ports.difference, stray);
		if (!found) continue;
		decks.push(found);
		for (const row of found.segments) {
			// 비교에 이미 연 덱에서 그 구간의 그림만 식별한다. 세대와 커밋은 화면이 따로 확인한다.
			for (const which of ['now', 'next'] as const) {
				const side = row[which];
				const source = deck[which];
				if (!side || !source) continue;
				const picture = reviewPicture(source, side.number - 1);
				if (picture) side.picture = createHash('sha256').update(picture).digest('hex');
			}
			const { id, now, next } = row;
			const drawn = known && !stray.has(id) ? made?.segments.filter((segment) => segment.id === id) : [now, next].flatMap((side) => side?.segment ?? []);
			for (const { scene } of drawn ?? []) reached.scenes.add(sourceScene(scene));
		}
		const style = known ? made : next;
		if (style) reached.themes.add(style.theme);
		texts.push(opened.text(known ? files.merged : files.next) ?? '');
	}

	const listed = new Set(decks.map(({ id }) => id));
	const tied = (path: string) => {
		const [id, hash, [theme]] = [deckId(path), mediaHash(path), themeOf(path)];
		if (id) return listed.has(id);
		if (hash) return texts.some((text) => text.includes('media:' + hash));
		if (theme) return reached.themes.has(theme);
		return !!scenes.get(path)?.some((scene) => reached.scenes.has(scene));
	};
	return {
		base: joined ? base : '', decks, files: changed.sort(), outside: changed.filter((path) => !tied(path)),
		conflict: failed || broken.size ? [...broken].sort() : null
	};
}

/** 막는 까닭에 적을 덱 설정과 구간이다. 화면처럼 덱의 제목과 구간 번호로 부른다. */
export const crossedNames = (decks: readonly DeckChange[]) => decks.flatMap(({ title, both, segments }) => {
	const crossed = segments.filter(({ both }) => both).map(({ now, next }) => {
		const side = next ?? now;
		return '「' + title + '」' + (side ? ' ' + side.number + '번' : '');
	});
	return both ? ['「' + title + '」 덱 설정', ...crossed] : crossed;
});
