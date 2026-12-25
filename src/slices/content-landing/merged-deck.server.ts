/** 두 쪽이 고친 덱을 Git이 제대로 합쳤는지 합친 트리에서 본다. 반영, 동기화, 따라잡기가 같은 판정을 쓴다. */
import { strayDeck, type Sides, type StrayDeck } from './merged-deck.wire.ts';

const DECK = /^decks\/[\w-]+\/deck\.json$/;
type Files = ReadonlyMap<string, { mode: string; oid: string }>;
export type StrayFile = StrayDeck & { path: string };

/**
 * both는 두 쪽이 함께 고쳐 글까지 보아야 하는 덱이다. lost는 글을 보지 않아도 어긋난 덱이다. Git은 이름을 바꾼 덱에 다른 쪽의 수정을 이어
 * 붙이므로, 한쪽만 고친 파일이 그쪽 것과 다르거나 한쪽에 없는 파일을 다른 쪽이 고쳤으면 그렇다. conflicted는 Git이 이미 충돌로 낸 파일이다.
 */
export function changedDecks(
	{ base, ours, theirs, merged }: Sides<Files> & { merged: Files }, conflicted: ReadonlySet<string> = new Set()
): { both: string[]; lost: string[] } {
	const paths = [...new Set([base, ours, theirs, merged].flatMap((tree) => [...tree.keys()]))].filter((path) => DECK.test(path));
	const both: string[] = [];
	const lost: string[] = [];
	for (const path of paths) {
		const [from, own, other, found] = [base, ours, theirs, merged].map((tree) => {
			const entry = tree.get(path);
			return entry && entry.mode + ' ' + entry.oid;
		});
		const apart = own !== other && own !== from && other !== from;
		if (apart && from && own && other && (found || conflicted.has(path))) both.push(path);
		else if (!conflicted.has(path) && (apart || found !== (own === from ? other : own))) lost.push(path);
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
 * Git이 합친 트리에서 어긋난 덱을 찾는다. 세 쪽은 커밋이고 merged는 트리다. conflicted는 Git이 충돌로 낸 파일이고, 그 덱에서는 충돌 표시 밖의
 * 구간만 본다.
 */
export async function strayDecks(
	git: Read, commits: Sides<string> & { merged: string }, conflicted: ReadonlySet<string>
): Promise<StrayFile[]> {
	const [base, ours, theirs, merged] = await Promise.all(
		[commits.base, commits.ours, commits.theirs, commits.merged].map((name) => deckFiles(git, name))
	);
	const { both, lost } = changedDecks({ base, ours, theirs, merged }, conflicted);
	const found: StrayFile[] = lost.map((path) => ({ path, segments: [], unread: false }));
	for (const path of both) {
		const [from, own, other, text] = await Promise.all([base, ours, theirs, merged].map((tree) => git(['cat-file', 'blob', tree.get(path)?.oid ?? ''])));
		const stray = strayDeck({ base: from, ours: own, theirs: other }, text, conflicted.has(path));
		if (stray) found.push({ path, ...stray });
	}
	return found.sort((a, b) => (a.path < b.path ? -1 : 1));
}
