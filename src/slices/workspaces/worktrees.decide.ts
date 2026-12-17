// git 이 낸 워크트리를 작업 공간 목록의 항목으로 가른다.
import {
	DuplicateWorktree,
	FoundWorktree,
	GoneWorktree,
	MisnamedWorktree,
	MissingWorktree,
	OpenableWorkspace,
	type ListedWorktree,
	type WorktreeEntry
} from './worktree.model.ts';
import { InvalidValue, type WorkspaceName } from './workspace-name.values.ts';

/**
 * 폴더 이름의 꼴이 틀리면 이름 꼴이 틀린 항목이다. 폴더가 없으면 폴더가 없는 항목이다. 폴더가 있는 워크트리 가운데
 * 폴더 이름이 같은 것이 둘 이상이면 모두 이름이 겹친 항목이다(폴더가 없는 것은 열 수 없으니 세지 않는다).
 * 나머지는 열 수 있다. 차례는 이름 순이고, 이름이 같으면 경로 순이다
 */
export function classifyWorktrees(listed: readonly ListedWorktree[]): WorktreeEntry[] {
	const named = new Map<ListedWorktree, WorkspaceName>();
	for (const worktree of listed) {
		const name = worktree.folder.workspaceName();
		if (!(name instanceof InvalidValue)) named.set(worktree, name);
	}
	const isShared = (name: WorkspaceName): boolean =>
		listed.filter((other) => other instanceof FoundWorktree && named.get(other)?.equals(name) === true).length > 1;

	const entries = listed.map((worktree): WorktreeEntry => {
		const name = named.get(worktree);
		if (name === undefined) return new MisnamedWorktree(worktree.folder, worktree.path, worktree.branch);
		if (worktree instanceof GoneWorktree) return new MissingWorktree(worktree.folder, worktree.path, worktree.branch);
		if (worktree instanceof FoundWorktree) {
			return isShared(name)
				? new DuplicateWorktree(name, worktree.path, worktree.branch)
				: new OpenableWorkspace(name, worktree.path, worktree.branch);
		}
		const unreachable: never = worktree;
		return unreachable;
	});

	const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
	/** 항목의 이름(폴더 이름)과 경로. 차례를 정하는 데만 쓴다 */
	const sortKey = (entry: WorktreeEntry): { name: string; path: string } => {
		if (entry instanceof OpenableWorkspace || entry instanceof DuplicateWorktree) {
			return { name: entry.name.text, path: entry.path.text };
		}
		if (entry instanceof MisnamedWorktree || entry instanceof MissingWorktree) {
			return { name: entry.folder.text, path: entry.path.text };
		}
		const unreachable: never = entry;
		return unreachable;
	};
	return entries.toSorted((a, b) => {
		const ka = sortKey(a);
		const kb = sortKey(b);
		return compareText(ka.name, kb.name) || compareText(ka.path, kb.path);
	});
}
