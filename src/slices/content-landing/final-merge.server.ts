/**
 * 최종본은 폴더째 합친다. 파일마다 합치면 한쪽이 이름을 고친 최종본을 다른 쪽이 지웠을 때 기록만 남는다. 또 Git은 지운 덱과 새 최종본의 파일을
 * 이름이 바뀐 것으로 짝지어, 한쪽을 고를 때 최종본의 파일까지 지운다. 그래서 Git에는 finals를 뺀 커밋을 합치게 하고, 최종본은 폴더마다 바꾼
 * 쪽의 것을 통째로 넣는다.
 */
import type { Sides } from './merged-deck.wire.ts';

/** 격리한 저장소에서 Git 명령 하나를 돌린다. input은 표준 입력이고, 답은 끝의 줄바꿈을 뗀 출력이다. */
type Run = (args: string[], input?: string) => Promise<string>;
/** ls-tree가 적는 꼴의 항목이고, 키는 이름이다. */
type Rows = Map<string, string>;

const FOLDER = 'finals';
const FOLDER_ROW = '040000 tree ';

async function rowsOf(git: Run, tree: string): Promise<Rows> {
	const rows = (await git(['ls-tree', '-z', tree])).split('\0').slice(0, -1);
	return new Map(rows.map((row) => [row.slice(row.indexOf('\t') + 1), row]));
}

const write = (git: Run, rows: readonly string[]) => git(['mktree', '-z'], rows.map((row) => row + '\0').join(''));

export type Apart = {
	/** finals를 뺀 커밋이다. 두 쪽의 부모는 base 하나다. */
	commits: Sides<string>;
	/** 한쪽만 바꿨거나 두 쪽이 같게 바꾼 최종본의 자리와 그것을 가진 쪽이다. */
	settled: ReadonlyMap<string, 'ours' | 'theirs'>;
	/** 두 쪽이 다르게 바꿔 사람이 골라야 하는 최종본의 자리다. */
	crossed: readonly string[];
	/** Git이 합친 트리에 settled의 최종본을 넣은 트리다. */
	join(tree: string): Promise<string>;
};

/** 세 커밋의 finals가 같으면 null이고, 그대로 합친다. */
export async function apartFinals(git: Run, commits: Sides<string>): Promise<Apart | null> {
	const roots = await Promise.all([commits.base, commits.ours, commits.theirs].map((name) => rowsOf(git, name)));
	const folders = roots.map((rows) => rows.get(FOLDER));
	// 폴더가 아닌 finals는 나누지 않는다.
	if (new Set(folders).size === 1 || folders.some((row) => row && !row.startsWith(FOLDER_ROW))) return null;
	const [from, own, other] = await Promise.all(folders.map(async (row): Promise<Rows> =>
		row ? rowsOf(git, row.slice(FOLDER_ROW.length, row.indexOf('\t'))) : new Map()));
	// UTF-8이 아닌 이름은 트리를 다시 쓸 때 다른 이름이 된다.
	if ([...roots, from, own, other].some((rows) => [...rows.keys()].some((name) => name.includes('\uFFFD')))) return null;
	const trees = await Promise.all(roots.map((rows) => write(git, [...rows].flatMap(([name, row]) => name === FOLDER ? [] : row))));
	const commit = (tree: string, ...parent: string[]) => git(['commit-tree', tree, ...parent, '-m', 'Set finals aside']);
	const base = await commit(trees[0]);
	const [ours, theirs] = await Promise.all([commit(trees[1], '-p', base), commit(trees[2], '-p', base)]);

	const settled = new Map<string, 'ours' | 'theirs'>();
	const crossed: string[] = [];
	const kept: string[] = [];
	for (const name of new Set([from, own, other].flatMap((rows) => [...rows.keys()]))) {
		const [before, mine, yours] = [from, own, other].map((rows) => rows.get(name));
		const place = FOLDER + '/' + name;
		if (mine !== yours && yours !== before && mine !== before) {
			crossed.push(place);
			continue;
		}
		const [side, row] = yours === before ? ['ours', mine] as const : ['theirs', yours] as const;
		settled.set(place, side);
		if (row) kept.push(row);
	}
	return {
		commits: { base, ours, theirs }, settled, crossed,
		async join(tree) {
			const rows = [...(await rowsOf(git, tree)).values()];
			return write(git, kept.length ? [...rows, FOLDER_ROW + await write(git, kept) + '\t' + FOLDER] : rows);
		}
	};
}

