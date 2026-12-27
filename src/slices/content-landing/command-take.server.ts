/** 실험의 덱 파일에서 구간의 버전을 다룬다. 화면의 버전 바꾸기와 같은 규칙을 쓰고, 저장은 자동 저장이나 hub save가 한다. */
import { randomUUID } from 'node:crypto';
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { requestCheckout } from './command-checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { cell, line, openWork, readOptions, segmentName, usage, type ConnectHub, type PinnedScenes, type SceneList } from './command-line.server.ts';
import { readDeckFile, replaceDeckFile } from './deck-file.server.ts';
import { deckAt } from './deck-history.server.ts';
import { decode } from './write-request.server.ts';

type File = { deck: { id: string; text: string }; scenes: SceneList; pins: PinnedScenes };
type Segment = { number: number; title: string; id: string };
type Take = { segment: Segment; name: string; id: string };
type Row = Take & { made?: string; why?: string; used: boolean; pair?: string; partners: Take[] };
type Label = { name?: string; why?: string };
type Refused = { ok: false; message: string; each?: string[] };
type Done<T> = ({ ok: true; text: string } & T) | Refused;
type Drawn = { scene: string; at?: string };
type SceneCode = {
	drawnScene(look: Drawn, generation: { scenes: Record<string, unknown>; failedPins: PinnedScenes['failedPins'] }): string | null;
	keptAt(scene: string): Promise<{ commit: string } | { problem: string }>;
	missing(look: Drawn): Promise<string | null>;
	same(a: Drawn, b: Drawn): Promise<boolean>;
	/** 그 커밋에서 닿는, 장면 코드를 마지막으로 바꾼 커밋 */
	lastSceneCommit(from: string): Promise<string | null>;
};
/** 버전의 규칙은 편집 슬라이스가, 장면 코드를 커밋과 견주는 일은 빌드 슬라이스가, 그릴 장면을 고르는 규칙은 재생과 함께 timeline이 맡는다. */
export type TakePorts = {
	sceneCode(root: string): SceneCode;
	listTakes(deck: File['deck'], segment?: string): { ok: true; rows: { segment: Segment; takes: Row[] }[] } | Refused;
	keepSegmentTakes(
		file: File, ids: readonly string[], label: Label, code: SceneCode, today: string, freshId: () => string
	): Promise<Done<{ rows: { kept: Take; next: Take }[] }>>;
	addSegmentTakes(
		file: File, wanted: readonly { id: string; source: string }[], old: { text: string; short: string; made: string; commit: string },
		label: Label, code: SceneCode, today: string, freshId: () => string
	): Promise<Done<{ rows: ({ added: Take; first: Take | null } | { same: Take | Segment })[] }>>;
	useSegmentTake(file: File, id: string, wanted: string, code: SceneCode): Promise<Done<{ swaps: { from: Take; to: Take; scene: string }[]; asked: Take }>>;
	labelSegmentTake(file: File, id: string, wanted: string, label: Label): Done<{ before: Take; after: Take }>;
	pairSegmentTakes(
		file: File, wanted: readonly { segment: string; take: string }[], off: boolean, freshId: () => string
	): Done<{ members: Take[]; moved: Take[]; lonely: Take[]; uneven: boolean }>;
	removeSegmentTakes(file: File, wanted: readonly { segment: string; take: string }[]): Done<{ removed: Take[]; single: Segment[]; lonely: Take[] }>;
	mergeSegmentTakes(
		file: File, into: string, ids: readonly string[], code: SceneCode, today: string
	): Promise<Done<{ places: Segment[]; takes: Take[] }>>;
	splitSegmentTake(
		file: File, id: string, wanted: string, code: SceneCode, freshId: () => string
	): Promise<Done<{ from: Take; to: Segment; single: boolean; lonely: Take[] }>>;
};

const USAGE = [
	'사용법: hub deck take ls <덱> [<구간 id>]',
	'        hub deck take keep <덱> <구간 id...> [--name <이름>] [--why <메모>]',
	'        hub deck take add <덱> <구간 id...> --from <커밋> [--segment <그 커밋의 구간 id>] [--name <이름>] [--why <메모>]',
	'        hub deck take use <덱> <구간 id> <버전>',
	'        hub deck take name <덱> <구간 id> <버전> [<새 이름>] [--why <메모>]',
	'        hub deck take pair <덱> <구간 id> <버전> <구간 id> <버전> [...]',
	'        hub deck take pair <덱> --off <구간 id> <버전> [...]',
	'        hub deck take rm <덱> <구간 id> <버전> [<구간 id> <버전> ...]',
	'        hub deck take merge <덱> <남길 구간 id> <합칠 구간 id...>',
	'        hub deck take split <덱> <구간 id> <버전>',
	'  <버전>은 ls에 나온 id나, 그 구간에서 하나뿐인 이름입니다.',
	'  keep      지금 모습을 버전으로 남기고, 이어서 고칠 새 버전을 씁니다. 이름과 메모는 새 버전의 것입니다.',
	'  add       그 커밋에서 구간이 쓰던 모습을 쓰지 않는 버전으로 더합니다.',
	'  use       버전을 바꿉니다. 짝인 버전도 함께 바꿉니다.',
	'  keep과 add에 구간을 여럿 적으면 덱을 한 번만 씁니다. 하나라도 할 수 없으면 아무것도 쓰지 않습니다.',
	'            --name과 --why는 모든 구간의 새 버전에 똑같이 적고, --segment는 구간이 하나일 때만 씁니다.',
	'  pair      함께 바꿀 버전을 짝짓습니다. --off는 짝에서 뺍니다.',
	'  rm        적은 버전을 한꺼번에 지웁니다. 쓰는 버전이 섞여 있으면 아무것도 지우지 않습니다.',
	'  merge     합칠 구간을 남길 구간의 버전으로 옮깁니다. 남길 구간의 자리와 쓰는 모습은 그대로이고 합친 구간은 목록에서 빠집니다.',
	'  split     쓰지 않는 버전 하나를 바로 뒤의 새 구간으로 꺼냅니다.',
	'종료 코드 · 0 마쳤습니다 · 1 하지 못했습니다 · 2 쓰는 법이 틀렸습니다'
].join('\n');

const options = (args: string[]) => readOptions(args, {
	name: { type: 'string' }, why: { type: 'string' }, from: { type: 'string' }, segment: { type: 'string' }, off: { type: 'boolean' }
});
type Read = NonNullable<ReturnType<typeof options>>;
type Input =
	| { kind: 'ls'; deck: string; id?: string }
	| { kind: 'keep'; deck: string; ids: string[]; label: Label }
	| { kind: 'add'; deck: string; wanted: { id: string; source: string }[]; label: Label; from: string }
	| { kind: 'use' | 'split'; deck: string; id: string; take: string }
	| { kind: 'rm'; deck: string; wanted: { segment: string; take: string }[] }
	| { kind: 'merge'; deck: string; into: string; ids: string[] }
	| { kind: 'name'; deck: string; id: string; take: string; label: Label }
	| { kind: 'pair'; deck: string; wanted: { segment: string; take: string }[]; off: boolean };

const ALLOWED: Record<string, readonly string[]> = {
	ls: [], keep: ['name', 'why'], add: ['name', 'why', 'from', 'segment'], use: [], name: ['why'], pair: ['off'], rm: [], merge: [], split: []
};

function readArgs({ values, positionals: [kind = '', deck, ...rest] }: Read): Input | null {
	const { name, why, from, segment, off } = values;
	const given = Object.keys(values).filter((key) => key !== 'server' && key !== 'help');
	const allowed = Object.hasOwn(ALLOWED, kind) ? ALLOWED[kind] : undefined;
	if (!allowed || given.some((key) => !allowed.includes(key)) || deck === undefined || !validDeckId(deck)) return null;
	if (rest.includes('') || segment === '' || name?.trim() === '') return null;
	const label: Label = { ...(name !== undefined && { name }), ...(why !== undefined && { why }) };
	const [id, take, renamed] = rest;
	if (kind === 'pair' || kind === 'rm') {
		const wanted = rest.flatMap((segment, at) => at % 2 ? [] : [{ segment, take: rest[at + 1] ?? '' }]);
		if (rest.length % 2 || wanted.length < (kind === 'rm' || off ? 1 : 2)) return null;
		return kind === 'rm' ? { kind, deck, wanted } : { kind, deck, wanted, off: off === true };
	}
	if (kind === 'ls') return rest.length > 1 ? null : { kind, deck, ...(id !== undefined && { id }) };
	if (id === undefined) return null;
	const ids = [...new Set(rest)];
	if (kind === 'keep') return { kind, deck, ids, label };
	if (kind === 'merge') return ids.length > 1 ? { kind, deck, into: id, ids: ids.slice(1) } : null;
	if (kind === 'add') {
		if (from === undefined || !/^[0-9a-f]{4,64}$/.test(from) || (segment !== undefined && ids.length > 1)) return null;
		return { kind, deck, wanted: ids.map((id) => ({ id, source: segment ?? id })), label, from };
	}
	if (take === undefined) return null;
	if (kind === 'use' || kind === 'split') return rest.length === 2 ? { kind, deck, id, take } : null;
	if (rest.length > 3 || (renamed === undefined && why === undefined) || renamed?.trim() === '') return null;
	return { kind: 'name', deck, id, take, label: { ...label, ...(renamed !== undefined && { name: renamed }) } };
}

const day = (at: number) => new Date(at).toLocaleDateString('sv-SE');
const place = ({ number, title, id }: Segment) => segmentName(number, title, id);
const named = ({ name, id }: Take) => `「${name}」 (${id})`;
const full = (take: Take) => `${place(take.segment)}의 ${named(take)}`;

function readText(site: Checkout, id: string) {
	const bytes = readDeckFile(site, id);
	if (!bytes) throw new Error(`decks/${id}/deck.json이 없습니다. 덱 id를 확인하세요.`);
	const text = decode(bytes);
	if (text === null) throw new Error(`decks/${id}/deck.json이 UTF-8 글이 아닙니다. hub deck check ${id}로 확인하세요.`);
	return { bytes, text };
}

/** 읽기만 하므로 허브에 묻지 않고, 라이브의 덱도 본다. */
async function list(deck: string, id: string | undefined, cwd: string, env: NodeJS.ProcessEnv, ports: TakePorts): Promise<number> {
	const here = await requestCheckout(cwd, env).catch(() => null);
	if (!here) throw new Error('라이브나 실험의 작업 사본에서 실행하세요.');
	const found = ports.listTakes({ id: deck, text: readText(await bindCheckout(here), deck).text }, id);
	if (!found.ok) throw new Error(cell(found.message));
	if (!found.rows.length) console.log(line(deck, '버전이 있는 구간이 없습니다.'));
	for (const { segment, takes } of found.rows) {
		console.log(line(place(segment), takes.length ? `버전 ${takes.length}개` : '버전이 없습니다.'));
		for (const [at, take] of takes.entries()) {
			console.log('  ' + line(String(at + 1), take.name, 'id ' + take.id, ...(take.used ? ['쓰는 중'] : []), ...(take.made ? [take.made] : []),
				...(take.why ? ['메모 ' + take.why] : []),
				...(take.pair === undefined ? [] : [take.partners.length ? '짝 ' + take.partners.map(full).join(', ') : `짝 없음 (${take.pair})`])));
		}
	}
	return 0;
}

/** 이 작업 사본의 이력에 있는 커밋에서 덱의 글을 읽는다. 이력 밖의 커밋은 가지를 지우면 사라져 다시 그릴 수 없다. */
async function oldDeck(root: string, deck: string, from: string, code: SceneCode) {
	const commit = await gitText(root, ['rev-parse', '--verify', '--quiet', from + '^{commit}']).catch(() => null);
	if (commit === null) throw new Error(`${from} 커밋을 찾지 못했습니다. 없는 커밋이거나 앞자리가 여러 커밋과 맞습니다. hub deck history ${deck}에서 고르세요.`);
	const short = commit.slice(0, 12);
	const inside = await gitText(root, ['merge-base', '--is-ancestor', commit, 'HEAD']).then(() => true, () => false);
	if (!inside) throw new Error(`${short} 커밋은 이 작업 사본의 이력에 없습니다. 라이브에 있는 커밋이면 hub catchup으로 먼저 합치세요.`);
	const bytes = await deckAt({ root, head: await gitText(root, ['rev-parse', '--verify', 'HEAD^{commit}']) }, deck, commit);
	const text = bytes && decode(bytes);
	if (!bytes) throw new Error(`${short} 커밋에 ${deck} 덱이 없습니다. hub deck history ${deck}에서 고르세요.`);
	if (text === null) throw new Error(`${short} 커밋의 ${deck} 덱이 UTF-8 글이 아닙니다.`);
	const scenes = await code.lastSceneCommit(commit);
	if (scenes === null) throw new Error('작업 사본의 커밋 이름이 40자가 아니라 버전에 적을 수 없습니다.');
	return { text, short, commit: scenes, made: day(Number(await gitText(root, ['show', '-s', '--format=%ct', commit])) * 1000) };
}

const lonelyLines = (deck: string, takes: readonly Take[]) => takes.map((take) => line(deck, `${full(take)} 버전은 짝을 잃었습니다.`));

/** 덱의 새 글과 알릴 줄을 만든다. 글이 null이면 고칠 것이 없다. */
async function change(input: Exclude<Input, { kind: 'ls' }>, file: File, root: string, ports: TakePorts): Promise<{ text: string | null; lines: string[] }> {
	const { deck } = input;
	const code = ports.sceneCode(root);
	// 목록의 map이 넘기는 번호를 randomUUID가 옵션으로 읽지 않게 감싼다.
	const freshId = () => randomUUID();
	const today = day(Date.now());
	const checked = <T extends { ok: true }>(done: T | Refused): T => {
		if (!done.ok) throw new Error([done.message, ...(done.each ?? [])].map(cell).join('\n  '));
		return done;
	};
	switch (input.kind) {
		case 'keep': {
			const { text, rows } = checked(await ports.keepSegmentTakes(file, input.ids, input.label, code, today, freshId));
			return { text, lines: rows.map(({ kept, next }) => line(deck, `${full(kept)} 버전을 남김`, `이어서 고칠 새 버전 ${named(next)}`)) };
		}
		case 'add': {
			const old = await oldDeck(root, deck, input.from, code);
			const { text, rows } = checked(await ports.addSegmentTakes(file, input.wanted, old, input.label, code, today, freshId));
			return { text: text === file.deck.text ? null : text, lines: rows.flatMap((row) => {
				if ('same' in row) {
					const { same } = row;
					return [line(deck, 'segment' in same ?
						`${old.short} 커밋의 모습은 ${full(same)} 버전과 같아 더하지 않았습니다.` : `${old.short} 커밋의 모습은 ${place(same)}의 지금 모습과 같아 더하지 않았습니다.`)];
				}
				return [
					line(deck, `${full(row.added)} 버전을 더함`, `${old.short} 커밋의 모습`, '쓰는 버전은 그대로'),
					...(row.first ? [line(deck, `지금 모습은 ${named(row.first)} 버전이 되었습니다.`)] : [])
				];
			}) };
		}
		case 'use': {
			const { text, swaps, asked } = checked(await ports.useSegmentTake(file, input.id, input.take, code));
			if (!swaps.length) return { text: null, lines: [line(deck, `${full(asked)}은 이미 쓰는 버전입니다.`)] };
			return { text, lines: swaps.map(({ from, to, scene }) => {
				const [name, commit] = scene.split('@');
				return line(deck, `${place(to.segment)} 버전을 ${named(from)}에서 ${named(to)}로 바꿈`,
					...(commit === undefined ? [] : [`그림은 ${commit.slice(0, 12)} 커밋의 ${name} 장면`]));
			}) };
		}
		case 'name': {
			const { text, before, after } = checked(ports.labelSegmentTake(file, input.id, input.take, input.label));
			if (text === file.deck.text) return { text: null, lines: [line(deck, `${full(before)}은 이미 그 이름과 메모입니다.`)] };
			return { text, lines: [line(deck, before.name === after.name ? `${full(after)}의 메모를 고침` : `${full(before)}의 이름을 「${after.name}」로 바꿈`)] };
		}
		case 'pair': {
			const { text, members, moved, lonely, uneven } = checked(ports.pairSegmentTakes(file, input.wanted, input.off, freshId));
			const same = text === file.deck.text;
			const all = members.map(full).join(', ');
			const done = input.off ? (same ? '짝이 없는 버전입니다.' : '짝에서 뺌') : same ? '이미 짝입니다.' : '짝지음';
			return { text: same ? null : text, lines: [
				line(deck, done, all),
				...moved.map((take) => line(deck, `${full(take)} 버전은 다른 짝에서 옮겼습니다.`)), ...lonelyLines(deck, lonely),
				...(uneven ? [line(deck, '쓰는 버전과 쓰지 않는 버전이 섞여 있습니다. hub deck take use로 한쪽을 고르면 함께 바뀝니다.')] : [])
			] };
		}
		case 'rm': {
			const { text, removed, single, lonely } = checked(ports.removeSegmentTakes(file, input.wanted));
			return { text, lines: [
				...removed.map((take) => line(deck, `${full(take)} 버전을 지움`)),
				...single.map((segment) => line(deck, `${place(segment)}에는 쓰는 모습 하나만 남아 버전이 없는 구간이 되었습니다.`)), ...lonelyLines(deck, lonely)
			] };
		}
		case 'merge': {
			const { text, places: [into, ...merged], takes } = checked(await ports.mergeSegmentTakes(file, input.into, input.ids, code, today));
			return { text, lines: [
				line(deck, `${place(into)}에 구간 ${merged.length}개를 합쳐 버전 ${takes.length}개가 됨`, '쓰는 모습은 그대로'),
				...merged.map((segment) => line(deck, `${place(segment)} 구간은 버전이 되어 목록에서 빠졌습니다.`))
			] };
		}
		case 'split': {
			const { text, from, to, single, lonely } = checked(await ports.splitSegmentTake(file, input.id, input.take, code, freshId));
			return { text, lines: [
				line(deck, `${full(from)} 버전을 ${place(to)} 구간으로 꺼냄`),
				...(single ? [line(deck, `${place(from.segment)}에는 쓰는 모습 하나만 남아 버전이 없는 구간이 되었습니다.`)] : []), ...lonelyLines(deck, lonely)
			] };
		}
	}
}

export async function deckTake(args: string[], cwd: string, env: NodeJS.ProcessEnv, connect: ConnectHub, ports: TakePorts): Promise<number> {
	const read = options(args);
	if (read?.values.help) return usage(USAGE, true);
	const input = read && readArgs(read);
	if (!input) return usage(USAGE);
	if (input.kind === 'ls') return list(input.deck, input.id, cwd, env, ports);
	// 새 모습이 들어오거나 그릴 장면이 바뀌는 것은 add와 use, split뿐이다. 나머지는 장면 선언이 없으면 칸의 값만 보지 못한다.
	const { site, scenes, pins } = await openWork(cwd, env, connect(read.values.server).ask, ['add', 'use', 'split'].includes(input.kind));
	const { bytes, text } = readText(site, input.deck);
	const done = await change(input, { deck: { id: input.deck, text }, scenes, pins }, site.root, ports);
	if (done.text !== null) replaceDeckFile(site, input.deck, bytes, Buffer.from(done.text));
	for (const row of done.lines) console.log(row);
	return 0;
}
