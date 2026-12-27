/** 두 쪽이 고친 덱을 Git이 제대로 합쳤는지 합친 트리에서 본다. 반영, 동기화, 따라잡기가 같은 판정을 쓴다. */
import { deckFile, renamesBetween } from './deck-names.server.ts';
import { strayDeck, type Sides, type StrayDeck } from './merged-deck.wire.ts';

const DECK = /^decks\/[\w-]+\/deck\.json$/;
type Entry = { mode: string; oid: string };
type Files = ReadonlyMap<string, Entry>;
export type StrayFile = StrayDeck & { path: string };
/** 덱 하나를 쪽마다 읽을 자리다. 한쪽이 이름을 바꿨으면 서로 다르고, path는 합친 뒤의 자리다. */
type DeckPaths = Sides<string> & { path: string };
type Move = readonly [from: string, to: string];

/** 한쪽만 이름을 바꿔 Git이 새 이름으로 이어 붙인 덱이다. 두 쪽이 다른 이름을 붙였거나 한쪽이 지운 덱은 들지 않아 어긋난 것으로 남는다. */
function movedDecks(
	{ base, ours, theirs, merged }: Sides<Files> & { merged: Files }, conflicted: ReadonlySet<string>, moves: readonly Move[]
): DeckPaths[] {
	const pairs = [...new Map(moves.map((move) => [move.join(' '), move])).values()].filter((move) => move.every((path) => DECK.test(path)));
	return pairs.flatMap(([from, to]) => {
		const crossed = pairs.filter((move) => move.includes(from) || move.includes(to)).length > 1;
		if (crossed || !base.has(from) || base.has(to) || merged.has(from) || !(merged.has(to) || conflicted.has(to))) return [];
		const [own, other] = [ours, theirs].map((tree) => tree.has(from) === tree.has(to) ? null : tree.has(to) ? to : from);
		return own && other ? [{ path: to, base: from, ours: own, theirs: other }] : [];
	});
}

/**
 * 이름을 바꾼 덱의 옛 폴더에 남은 파일과 옮길 자리다. 다른 쪽이 그 폴더 안에 새로 만든 폴더(첫 요청의 requests)는 Git이 따라 옮기지 않는다. 두면
 * 덱 파일 없는 폴더가 읽지 못한 덱으로 남는다. 옮길 자리에 이미 파일이 있으면 그대로 둔다.
 */
export function leftFiles(trees: Sides<Files> & { merged: Files }, conflicted: ReadonlySet<string>, moves: readonly Move[]): Move[] {
	const free = (path: string) => !trees.merged.has(path) && !conflicted.has(path);
	return movedDecks(trees, conflicted, moves).flatMap(({ base, path }) => {
		const [from, to] = [base, path].map((file) => file.slice(0, file.lastIndexOf('/') + 1));
		return [...trees.merged.keys()].filter((file) => file.startsWith(from)).map((file): Move => [file, to + file.slice(from.length)])
			.filter(([, next]) => free(next));
	});
}

/**
 * both는 두 쪽이 함께 고쳐 글까지 보아야 하는 덱이다. lost는 글을 보지 않아도 어긋난 덱이다. 한쪽만 고친 파일이 그쪽 것과 다르거나 한쪽에 없는
 * 파일을 다른 쪽이 고쳤으면 그렇다. Git은 이름을 바꾼 덱에 다른 쪽의 수정을 이어 붙이므로, moves에 든 덱은 앞뒤의 이름을 이어 하나로 본다.
 * conflicted는 Git이 이미 충돌로 낸 파일이다.
 */
export function changedDecks(
	trees: Sides<Files> & { merged: Files }, conflicted: ReadonlySet<string> = new Set(), moves: readonly Move[] = []
): { both: DeckPaths[]; lost: string[] } {
	const { base, ours, theirs, merged } = trees;
	const moved = movedDecks(trees, conflicted, moves);
	const known = new Set(moved.flatMap((deck) => [deck.base, deck.path]));
	const paths = [...new Set([base, ours, theirs, merged].flatMap((tree) => [...tree.keys()]))].filter((path) => DECK.test(path) && !known.has(path));
	const both: DeckPaths[] = [];
	const lost: string[] = [];
	for (const deck of [...moved, ...paths.map((path) => ({ path, base: path, ours: path, theirs: path }))]) {
		const [from, own, other, found] = [base.get(deck.base), ours.get(deck.ours), theirs.get(deck.theirs), merged.get(deck.path)]
			.map((entry) => entry && entry.mode + ' ' + entry.oid);
		const apart = own !== other && own !== from && other !== from;
		if (apart && from && own && other && (found || conflicted.has(deck.path))) both.push(deck);
		else if (!conflicted.has(deck.path) && (apart || found !== (own === from ? other : own))) lost.push(deck.path);
	}
	return { both, lost };
}

/** 격리한 저장소에서 Git 명령 하나의 출력을 읽는다. */
type Read = (args: string[]) => Promise<string>;

/** 일반 파일이 아닌 덱은 글로 읽히지 않아 뒤에서 걸린다. */
async function deckFiles(git: Read, tree: string): Promise<Files> {
	const rows = (await git(['ls-tree', '-r', '-z', '--full-tree', tree, '--', 'decks'])).split('\0').slice(0, -1);
	return new Map(rows.map((row) => {
		const [mode, , oid] = row.slice(0, row.indexOf('\t')).split(' ');
		return [row.slice(row.indexOf('\t') + 1), { mode, oid }];
	}));
}

/**
 * Git이 합친 트리에서 어긋난 덱(strays)과 이름을 바꾼 덱의 옛 폴더에 남은 파일(left)을 찾는다. 세 쪽은 커밋이고 merged는 트리다. conflicted는 Git이 충돌로 낸 파일이고, 그 덱에서는 충돌 표시 밖의
 * 구간만 본다.
 */
export async function readMerged(
	git: Read, commits: Sides<string> & { merged: string }, conflicted: ReadonlySet<string>
): Promise<{ strays: StrayFile[]; left: { from: string; to: string; entry: Entry }[] }> {
	const [base, ours, theirs, merged] = await Promise.all(
		[commits.base, commits.ours, commits.theirs, commits.merged].map((name) => deckFiles(git, name))
	);
	const moves = (await Promise.all([commits.ours, commits.theirs].map((side) => renamesBetween(git, commits.base, side)))).flat()
		.map(({ from, to }): Move => [deckFile(from), deckFile(to)]);
	const { both, lost } = changedDecks({ base, ours, theirs, merged }, conflicted, moves);
	const found: StrayFile[] = lost.map((path) => ({ path, segments: [], unread: false }));
	for (const { path, ...at } of both) {
		const files = [base.get(at.base), ours.get(at.ours), theirs.get(at.theirs), merged.get(path)];
		const [from, own, other, text] = await Promise.all(files.map((file) => git(['cat-file', 'blob', file?.oid ?? ''])));
		const stray = strayDeck({ base: from, ours: own, theirs: other }, text, conflicted.has(path));
		if (stray) found.push({ path, ...stray });
	}
	const left = leftFiles({ base, ours, theirs, merged }, conflicted, moves).flatMap(([from, to]) => {
		const entry = merged.get(from);
		return entry ? [{ from, to, entry }] : [];
	});
	return { strays: found.sort((a, b) => (a.path < b.path ? -1 : 1)), left };
}
