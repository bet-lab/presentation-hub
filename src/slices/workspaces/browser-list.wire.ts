// 경계. 작업 공간 목록의 항목을 JSON 으로 쓴다. 브라우저로 가는 목록(/workspaces.json)은 기기의 경로를 싣지 않는다.
import { Detached, DuplicateWorktree, MisnamedWorktree, MissingWorktree, OpenableWorkspace, type Branch, type WorktreeEntry } from './worktree.model.ts';
import { BranchName } from './workspace-name.values.ts';

/**
 * 브라우저로 가는 작업 공간 목록. name 은 폴더 이름이라 하나뿐이지 않다(이름이 겹치면 둘 다 실린다). branch 는 꺼낸 브랜치이고 분리된
 * HEAD 면 null 이다. blocked 는 열 수 없는 까닭을 적은 문장이고, 열 수 있으면 null 이다. 차례는 이름 순이다
 */
export type BrowserWorkspaceListJson = {
	workspaces: { name: string; branch: string | null; openable: boolean; blocked: string | null }[];
};

/** 열 수 없는 까닭: 폴더 이름이 작업 공간 이름의 꼴이 아니다 */
const MISNAMED = '이름은 소문자·숫자·하이픈으로 64자까지 쓸 수 있습니다';
/** 열 수 없는 까닭: 폴더 이름이 같은 워크트리가 둘 이상이다 */
const DUPLICATE = '같은 이름의 폴더가 둘 있습니다';
/** 열 수 없는 까닭: 워크트리의 폴더가 없다 */
const MISSING = '폴더가 없습니다';

/** 워크트리가 꺼낸 브랜치의 이름. 분리된 HEAD 면 null 이다 */
export function branchJson(branch: Branch): string | null {
	if (branch instanceof BranchName) return branch.text;
	if (branch instanceof Detached) return null;
	const unreachable: never = branch;
	return unreachable;
}

const entryJson = (entry: WorktreeEntry): BrowserWorkspaceListJson['workspaces'][number] => {
	if (entry instanceof OpenableWorkspace) return { name: entry.name.text, branch: branchJson(entry.branch), openable: true, blocked: null };
	if (entry instanceof DuplicateWorktree) return { name: entry.name.text, branch: branchJson(entry.branch), openable: false, blocked: DUPLICATE };
	if (entry instanceof MisnamedWorktree) return { name: entry.folder.text, branch: branchJson(entry.branch), openable: false, blocked: MISNAMED };
	if (entry instanceof MissingWorktree) return { name: entry.folder.text, branch: branchJson(entry.branch), openable: false, blocked: MISSING };
	const unreachable: never = entry;
	return unreachable;
};

/** 작업 공간 목록의 항목을 브라우저로 가는 목록으로 쓴다. 차례는 그대로다 */
export function browserWorkspaceList(entries: readonly WorktreeEntry[]): BrowserWorkspaceListJson {
	return { workspaces: entries.map(entryJson) };
}
