/** 편집기와 같은 연산으로 실험의 덱 파일을 고친다. 저장은 하지 않으므로 자동 저장이나 hub save가 커밋한다. */
import { randomUUID } from 'node:crypto';
import { validDeckId } from './command-experiment.wire.ts';
import { cell, line, openWork, readOptions, usage, type ConnectHub, type SceneList } from './command-line.server.ts';
import { edited, readDeckFile, replaceDeckFile } from './deck-file.server.ts';
import { decode } from './write-request.server.ts';

type Place = 'first' | 'last' | { after: string };
type DeckText = { id: string; text: string };
type Edited = { text: string; ids: string[]; count: number; linked: number };
type Refused = { ok: false; message: string };
/** 연산과 덱의 검사는 편집 슬라이스가 맡는다. */
export type SegmentPorts = {
	editSegments(
		file: DeckText, ids: readonly string[], change: { kind: 'dup' } | { kind: 'rm' } | { kind: 'mv'; place: Place }, scenes: SceneList, freshId: () => string
	): ({ ok: true } & Edited) | Refused;
	passSegments(
		from: DeckText, to: DeckText, ids: readonly string[], how: { place: Place; redraw: boolean; move: boolean },
		scenes: SceneList, freshId: () => string
	): ({ ok: true; left: string | null } & Edited) | Refused;
};

const USAGE = [
	'사용법: hub deck segment dup <덱> <구간 id...>',
	'        hub deck segment rm <덱> <구간 id...>',
	'        hub deck segment mv <덱> <구간 id...> [--to <덱>] (--first | --last | --after <구간 id>) [--fit keep|redraw]',
	'        hub deck segment cp <덱> <구간 id...> --to <덱> [--first | --last | --after <구간 id>] [--fit keep|redraw]',
	'  --to      받는 덱입니다. cp에서 자리를 적지 않으면 맨 뒤에 넣습니다.',
	'  --fit     비율이 다른 덱에 넣을 때 만든 모양을 그대로 두거나(keep, 기본값) 받는 덱의 비율로 다시 그립니다(redraw).',
	'종료 코드 · 0 고쳤습니다 · 1 고치지 못했습니다 · 2 쓰는 법이 틀렸습니다'
].join('\n');

type Args = { kind: 'dup' | 'rm' | 'mv' | 'cp'; deck: string; ids: string[]; to: string | null; place: Place; redraw: boolean };

function readArgs({ values, positionals: [kind, deck, ...ids] }: NonNullable<ReturnType<typeof options>>): Args | null {
	const { first, last, after, to, fit } = values;
	const places = [...(first ? ['first' as const] : []), ...(last ? ['last' as const] : []), ...(after === undefined ? [] : [{ after }])];
	if (deck === undefined || !validDeckId(deck) || !ids.length || ids.includes('') || after === '' || places.length > 1) return null;
	if ((to !== undefined && !validDeckId(to)) || (fit !== undefined && (to === undefined || (fit !== 'keep' && fit !== 'redraw')))) return null;
	const args = { deck, ids, to: to ?? null, place: places[0] ?? 'last' as const, redraw: fit === 'redraw' };
	if (kind === 'dup' || kind === 'rm') return places.length || to !== undefined ? null : { ...args, kind };
	if (kind === 'mv') return places.length ? { ...args, kind } : null;
	return kind === 'cp' && to !== undefined ? { ...args, kind } : null;
}

const options = (args: string[]) => readOptions(args, {
	to: { type: 'string' }, first: { type: 'boolean' }, last: { type: 'boolean' }, after: { type: 'string' }, fit: { type: 'string' }
});

export async function deckSegment(args: string[], cwd: string, env: NodeJS.ProcessEnv, connect: ConnectHub, ports: SegmentPorts): Promise<number> {
	const read = options(args);
	if (read?.values.help) return usage(USAGE, true);
	const input = read && readArgs(read);
	if (!input) return usage(USAGE);
	const { kind, deck: id, ids, place, redraw } = input;
	const { ask, hub } = connect(read.values.server);
	const { site, scenes } = await openWork(cwd, env, ask);
	const load = (name: string) => {
		const bytes = readDeckFile(site, name);
		if (!bytes) throw new Error(`decks/${name}/deck.json이 없습니다. 덱 id를 확인하세요.`);
		const text = decode(bytes);
		if (text === null) throw new Error(`decks/${name}/deck.json이 UTF-8 글이 아닙니다. hub deck check ${name}로 확인하세요.`);
		return { bytes, text };
	};
	const write = (name: string, before: Buffer, text: string) => replaceDeckFile(site, name, before, Buffer.from(text));
	// 목록의 map이 넘기는 번호를 randomUUID가 옵션으로 읽지 않게 감싼다.
	const freshId = () => randomUUID();
	const from = load(id);
	const count = (words: string, { count, ids: made }: Edited) => [`구간 ${count}개 ${words}`, ...(made.length ? ['새 id ' + made.join(', ')] : [])];
	const linked = (done: Edited) => {
		if (done.linked) console.log(line(id, `이어진 구간 ${done.linked}개 가운데 일부입니다.`));
	};

	if (input.to === null || (kind === 'mv' && input.to === id)) {
		const change = kind === 'dup' || kind === 'rm' ? { kind } : { kind: 'mv' as const, place };
		const done = ports.editSegments({ id, text: from.text }, ids, change, scenes, freshId);
		if (!done.ok) throw new Error(cell(done.message));
		if (change.kind === 'mv' && done.text === from.text) {
			console.log(line(id, '구간이 이미 그 자리에 있습니다.'));
			return 0;
		}
		write(id, from.bytes, done.text);
		console.log(line(id, ...count({ dup: '복제', rm: '지움', mv: '옮김' }[change.kind], done)));
		linked(done);
		return 0;
	}

	const to = input.to === id ? from : load(input.to);
	const done = ports.passSegments({ id, text: from.text }, { id: input.to, text: to.text }, ids, { place, redraw, move: kind === 'mv' }, scenes, freshId);
	if (!done.ok) throw new Error(cell(done.message));
	// 받는 덱을 먼저 쓴다. 사이에 끊겨도 구간이 사라지지 않고 두 덱에 남는다.
	if (done.left !== null && !load(id).bytes.equals(from.bytes)) throw edited(id);
	write(input.to, to.bytes, done.text);
	console.log(line(input.to, ...count('넣음', done)));
	if (done.left !== null) {
		try {
			write(id, from.bytes, done.left);
		} catch (cause) {
			// 고른 id는 덱에 있는 것뿐이고 셸이 풀어 읽는 글자가 있으면 따옴표로 싼다.
			const names = ids.map((name) => /^[\w.-]+$/.test(name) ? name : `'${name.replaceAll("'", String.raw`'\''`)}'`);
			const again = [hub, 'deck segment rm', id, ...(ids.some((name) => name.startsWith('-')) ? ['--'] : []), ...names].join(' ');
			// 같은 이동을 다시 실행하면 받는 덱에 구간이 두 벌 들어간다. 다시 실행하라는 말은 뺀다.
			const why = !(cause instanceof Error) ? String(cause) : 'fact' in cause ? String(cause.fact) : cause.message;
			throw new Error(`${why} 구간이 두 덱에 남았습니다. 이동을 다시 실행하지 말고 ${again} 명령으로 원본에서 빼세요.`, { cause });
		}
		console.log(line(id, `구간 ${done.count}개 뺌`));
	}
	linked(done);
	return 0;
}
