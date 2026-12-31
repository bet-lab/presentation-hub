/**
 * 지금 없는 덱마다 그 「없음」을 만든 커밋을 찾는다. 커밋의 날짜로 고르지 않고 HEAD에서 갈래마다 거슬러 간다. 덱이 없던 부모로는 더 가고, 있던
 * 부모를 만나면 거기서 사라진 것이다. 그래서 그 뒤에 되살린 삭제나 옛 이름을 떠난 일에는 닿지 않는다. 갈래가 합쳐진 곳에서는 갈라지기 전과
 * 견주어, 한쪽만 아는 마지막 판을 가진 쪽을 따른다.
 */
import { editorOf } from '../../platform/editor.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { deckFile, deckIdOf } from './deck-names.server.ts';

/** 거슬러 읽은 커밋이다. 자식이 부모보다 먼저 온다. */
export type Walked = { commit: string; parents: string[]; at: number };
/** 커밋 하나에서 사라진 덱이다. to는 이름을 바꿨을 때의 새 이름이다. */
type Row = { commit: string; at: number; by: string | null; to?: string };
/**
 * 덱이 없어진 커밋이다. turn은 읽은 차례이고 작을수록 새것이다. kept는 마지막 판을 가진 부모이고, before와 folder는 그 판의 덱 파일과 폴더의
 * 해시다. merge는 합치기가 없앤 것이다. unsure는 저장소에 이력의 일부만 있어 이것이 마지막 삭제인지 가릴 수 없다는 뜻이다.
 */
export type Absence = Row & { id: string; turn: number; kept: string; before: string; folder: string; merge: boolean; unsure?: true };
/** 한 부모에서 본 까닭이다. older는 읽은 범위 앞의 일이라 모르고, null은 그 갈래에 있던 적이 없다. */
type Cause = Absence | 'older' | null;
/** 갈라지기 전과 견주려면 읽어야 하는 두 갈래와 덱이다. */
type Ask = { pair: string; id: string };
/** 덱 하나의 까닭을 정하기에 모자란 것이다. doubt는 읽은 범위의 앞을 알아야 가릴 수 있다는 뜻이다. */
type Need = { asks: Ask[]; doubt: boolean };

const lines = (names: readonly string[]) => names.map((name) => name + '\n').join('');
export const folderIn = (commit: string, id: string) => commit + ':decks/' + id;
const fileIn = (commit: string, id: string) => commit + ':' + deckFile(id);

/** 이 이름(<커밋>:<경로>)들이 가리키는 파일이나 폴더의 해시를 한 번에 읽는다. 저장소에 없으면 null이다. */
export async function objectsAt(root: string, names: readonly string[]): Promise<Map<string, string | null>> {
	if (!names.length) return new Map();
	const rows = (await gitText(root, ['cat-file', '--batch-check=%(objectname)'], { input: lines(names) })).split('\n');
	return new Map(names.map((name, i) => [name, rows[i].endsWith(' missing') ? null : rows[i]]));
}

/** 덱마다, 덱이 사라진 커밋의 차례와 줄이다. 합치기는 그 덱을 가졌던 부모마다 한 줄이다. */
async function lossesIn(root: string, walk: readonly Walked[], turns: ReadonlyMap<string, number>): Promise<Map<string, Map<number, Row[]>>> {
	const losses = new Map<string, Map<number, Row[]>>();
	if (!walk.length) return losses;
	const output = await gitBytes(root, [
		'log', '--no-walk=unsorted', '--stdin', '--diff-merges=separate', '-M', '--diff-filter=DR', '--raw', '--no-abbrev', '-z',
		'--format=%H%x00%ct%x00%an', '--', 'decks'
	], { input: lines(walk.map(({ commit }) => commit)) });
	// 저자는 허브 밖에서 온 글이라 UTF-8이 아닐 수 있다. 이름을 바꾼 파일에는 새 경로가 하나 더 붙는다.
	const commits = new TextDecoder().decode(output)
		.matchAll(/([0-9a-f]{40,64})\0(\d+)\0([^\0]*)\0((?:[\0\n]*:[^\0]+\0[^\0]+\0(?:decks\/[^\0]+\0)?)+)/g);
	for (const [, commit, time, author, files] of commits) {
		const turn = turns.get(commit);
		for (const [, path, next] of files.matchAll(/:[^\0]+ [DR]\d*\0([^\0]+)\0(decks\/[^\0]+)?/g)) {
			const id = deckIdOf(path);
			if (turn === undefined || id === undefined || !validDeckId(id)) continue;
			const rows = losses.get(id) ?? new Map<number, Row[]>();
			const row = { commit, at: Number(time) * 1000, by: editorOf(author), to: next && deckIdOf(next) };
			losses.set(id, rows.set(turn, [...rows.get(turn) ?? [], row]));
		}
	}
	return losses;
}

const pairOf = (one: string, other: string) => [one, other].sort().join(' ');

/** 이력의 커밋과, 커밋마다 부모들의 차례다. turns는 커밋의 차례다. shallow면 저장소에 이력의 일부만 있어, 부모가 없는 커밋 앞을 모른다. */
type Graph = { walk: readonly Walked[]; links: readonly number[][]; turns: ReadonlyMap<string, number>; shallow: boolean };

/**
 * 두 커밋이 갈라지기 전의 커밋들이다. git merge-base --all과 같다. 자식이 부모보다 먼저 오므로 한 번 훑으면 된다. 갈라진 두 쪽이 모두 저장소에
 * 없는 이력으로 이어지면 거기에 더 있을 수 있어 null이다.
 */
function basesOf({ walk, links, shallow }: Graph, one: number, other: number): string[] | null {
	const marks = new Uint8Array(walk.length);
	marks[one] |= 1;
	marks[other] |= 2;
	const bases: string[] = [];
	let beyond = 0;
	for (let turn = Math.min(one, other); turn < walk.length; turn++) {
		if (!marks[turn]) continue;
		if (marks[turn] === 3) bases.push(walk[turn].commit);
		// 4는 이미 찾은 커밋의 조상이라는 표시다.
		const mark = marks[turn] >= 3 ? 7 : marks[turn];
		for (const next of links[turn]) marks[next] |= mark;
		if (shallow && !links[turn].length && mark < 3) beyond |= mark;
	}
	return beyond === 3 ? null : bases;
}

/** 견줄 때 읽은 것을 덱끼리 나눠 쓴다. */
function openSeen(root: string, graph: Graph) {
	const objects = new Map<string, string | null>();
	const bases = new Map<string, string[] | null>();

	async function read(decks: readonly { commit: string; id: string }[]): Promise<void> {
		const names = new Set(decks.flatMap(({ commit, id }) => [folderIn(commit, id), fileIn(commit, id)]));
		for (const [name, oid] of await objectsAt(root, [...names].filter((name) => !objects.has(name)))) objects.set(name, oid);
	}

	/** 덱 파일이 없으면 폴더에 다른 파일이 남았어도 덱이 없는 것이다. */
	function deckIn(commit: string, id: string): { before: string; folder: string } | null {
		const [before, folder] = [objects.get(fileIn(commit, id)), objects.get(folderIn(commit, id))];
		return before && folder ? { before, folder } : null;
	}

	/**
	 * 두 갈래가 갈라지기 전의 폴더다. 그때 덱이 없었으면 빈 목록이고, 아직 읽지 않았으면 undefined, 알 수 없으면 null이다. 갈라지기 전이
	 * 여럿이고 그 가운데 덱이 없던 것이 있으면, 한쪽은 삭제를 알고도 다시 둔 것이라 없었던 것으로 본다.
	 */
	function forked({ pair, id }: Ask): string[] | null | undefined {
		const found = bases.get(pair);
		if (!found) return found;
		if (found.some((base) => !objects.has(fileIn(base, id)))) return undefined;
		const folders = found.flatMap((base) => deckIn(base, id)?.folder ?? []);
		return folders.length === found.length ? folders : [];
	}

	async function learn(asks: readonly Ask[]): Promise<void> {
		for (const { pair } of asks) {
			if (bases.has(pair)) continue;
			const [one, other] = pair.split(' ').flatMap((commit) => graph.turns.get(commit) ?? []);
			bases.set(pair, basesOf(graph, one, other));
		}
		await read(asks.flatMap(({ pair, id }) => (bases.get(pair) ?? []).map((commit) => ({ commit, id }))));
	}

	return { read, deckIn, forked, learn };
}
type Seen = ReturnType<typeof openSeen>;

/**
 * 갈래가 합쳐진 곳(turn)의 까닭이다. 덱을 가졌던 부모의 까닭은 이 합치기 자신이다. 다른 쪽도 아는 판은 버려도 잃은 것이 없으므로 한쪽만 아는 판
 * 가운데 새것을 따른다. 모두 아는 판이면 이미 지운 쪽을 따른다. 정하기에 모자란 것은 need에 적는다.
 */
function settle(sides: readonly { parent: string; cause: Cause }[], turn: number, seen: Seen, need: Need): Cause {
	const causes = [...new Set(sides.map(({ cause }) => cause))].filter((cause) => cause !== null);
	if (causes.length < 2) return causes[0] ?? null;
	const known = (cause: Absence, parent: string) => {
		let found = false;
		for (const other of sides) {
			if (other.cause === cause || other.cause === null) continue;
			const ask = { pair: pairOf(parent, other.parent), id: cause.id };
			const before = seen.forked(ask);
			if (before === undefined) need.asks.push(ask);
			// 범위 앞에서 고친 판을 지웠거나 이름을 바꿨으면 그쪽이 마지막이다.
			if (before === null || (other.cause === 'older' && before?.length && (before.includes(cause.folder) || cause.turn === turn))) need.doubt = true;
			if (!before?.length) continue;
			// 갈라진 뒤로 고치지 않았거나, 양쪽이 똑같이 고쳤거나, 다른 쪽이 이름을 바꿔 Git이 이쪽의 편집을 새 이름으로 옮겼다.
			found ||= before.includes(cause.folder) || (other.cause !== 'older' &&
				(other.cause.folder === cause.folder || (cause.turn === turn && other.cause.to !== undefined)));
		}
		return found;
	};
	const all = sides.flatMap(({ parent, cause }) => cause === null || cause === 'older' ? [] : [{ cause, fresh: !known(cause, parent) }]);
	const newest = (want: (one: typeof all[number]) => boolean) => all.filter(want).map(({ cause }) => cause).sort((a, b) => a.turn - b.turn).at(0);
	return newest(({ fresh }) => fresh) ??
		// 이름을 바꾼 쪽이 있으면 그 덱은 새 이름으로 살아 있다.
		newest(({ cause }) => cause.turn !== turn && cause.to !== undefined) ?? newest(({ cause }) => cause.turn !== turn) ??
		(causes.includes('older') ? 'older' : newest(() => true) ?? null);
}

/** HEAD에 없는 덱 하나의 까닭이다. 사라진 커밋(rows)은 이력의 앞에서 most개까지 읽었다. */
function causeOf({ walk, links, shallow }: Graph, most: number, id: string, rows: ReadonlyMap<number, Row[]>, seen: Seen, need: Need): Cause {
	/** 이 커밋에서 덱이 사라졌고 이 부모는 덱을 가졌으면 그 마지막 판이다. */
	const keptBy = (turn: number, parent: string) => rows.has(turn) ? seen.deckIn(parent, id) : null;
	const absent = new Uint8Array(walk.length);
	absent[0] = 1;
	let last = 0;
	for (let turn = 0; turn <= last; turn++) {
		if (!absent[turn]) continue;
		for (let k = 0; k < links[turn].length; k++) {
			const next = links[turn][k];
			if (next >= most || absent[next] || keptBy(turn, walk[turn].parents[k])) continue;
			absent[next] = 1;
			last = Math.max(last, next);
		}
	}
	const causes: Cause[] = [];
	for (let turn = last; turn >= 0; turn--) {
		if (!absent[turn]) continue;
		// 한 갈래로 이어진 커밋이 대부분이다.
		if (links[turn].length === 1 && links[turn][0] < most && !rows.has(turn)) {
			causes[turn] = causes[links[turn][0]] ?? null;
			continue;
		}
		const { parents } = walk[turn];
		if (!parents.length) {
			causes[turn] = shallow ? 'older' : null;
			continue;
		}
		const lost = rows.get(turn) ?? [];
		// 합치기가 이름을 바꾼 것은 모든 부모의 덱이 같은 새 이름으로 갔을 때다. 한 부모에서만 그러면 다른 부모에 있던 비슷한 덱이다.
		const to = lost.length === parents.length && lost.every((row) => row.to === lost[0].to) ? lost[0].to : undefined;
		const sides = parents.map((parent, k) => {
			const deck = keptBy(turn, parent);
			if (deck) return { parent, cause: { ...lost[0], to, id, turn, kept: parent, ...deck, merge: parents.length > 1 } };
			const next = links[turn][k];
			return { parent, cause: next >= most ? 'older' as const : causes[next] ?? null };
		});
		causes[turn] = settle(sides, turn, seen, need);
	}
	return causes[0] ?? null;
}

/** 이력(walk)의 앞에서 most개 안에 사라져 지금 없는 덱마다 그 까닭을 준다. 그보다 앞에서 없어진 덱은 빠진다. */
export async function absences(
	root: string, walk: readonly Walked[], { most, shallow, there }: { most: number; shallow: boolean; there: ReadonlySet<string | undefined> }
): Promise<Absence[]> {
	const turns = new Map(walk.map(({ commit }, turn) => [commit, turn]));
	// 갈라지기 전의 커밋은 most보다 앞에 있을 수 있어 그래프는 끝까지 잇는다.
	const graph = { walk, turns, shallow, links: walk.map(({ parents }) => parents.flatMap((parent) => turns.get(parent) ?? [])) };
	const seen = openSeen(root, graph);
	const found: Absence[] = [];

	/** reach개까지 읽은 줄로 정한다. 그 앞을 알아야 하는 덱은 까닭을 정하지 않고 돌려준다. 끝까지 읽었으면 알 길이 없으므로 unsure로 둔다. */
	async function settleAll(losses: ReadonlyMap<string, Map<number, Row[]>>, reach: number): Promise<Set<string>> {
		const doubtful = new Set<string>();
		let left = [...losses].filter(([id]) => !there.has(id));
		await seen.read(left.flatMap(([id, rows]) => [...rows.keys()].flatMap((turn) => walk[turn].parents.map((commit) => ({ commit, id })))));
		// 견줄 것이 모자란 덱만 읽은 뒤 다시 본다. 읽은 것은 남으므로 같은 것을 두 번 묻지 않는다.
		while (left.length) {
			const asks: Ask[] = [];
			left = left.filter(([id, rows]) => {
				const need: Need = { asks: [], doubt: false };
				const cause = causeOf(graph, reach, id, rows, seen, need);
				asks.push(...need.asks);
				if (need.asks.length) return true;
				if (need.doubt && reach < walk.length) doubtful.add(id);
				else if (cause && cause !== 'older' && cause.turn < most) found.push(need.doubt ? { ...cause, unsure: true } : cause);
				return false;
			});
			await seen.learn(asks);
		}
		return doubtful;
	}

	const near = await lossesIn(root, walk.slice(0, most), turns);
	const doubtful = await settleAll(near, most);
	if (doubtful.size) {
		const far = await lossesIn(root, walk.slice(most), turns);
		await settleAll(new Map([...doubtful].map((id) => [id, new Map([...near.get(id) ?? [], ...far.get(id) ?? []])])), walk.length);
	}
	return found;
}
