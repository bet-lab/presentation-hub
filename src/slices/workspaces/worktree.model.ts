// 내용 리포의 워크트리: git 이 낸 사실과, 작업 공간 목록의 항목(열 수 있음, 이름 꼴이 틀림, 이름이 겹침, 폴더가 없음).
import type { BranchName, FolderName, WorkspaceName, WorktreePath } from './workspace-name.values.ts';

/** 브랜치를 꺼내지 않은(분리된 HEAD) 워크트리 */
export class Detached {
	declare private readonly nominal: void;
}

export type Branch = BranchName | Detached;

// ---------- git 이 낸 사실 ----------

/** 폴더가 있는 워크트리. 경로는 실제 경로다 */
export class FoundWorktree {
	declare private readonly nominal: void;
	constructor(
		readonly folder: FolderName,
		readonly path: WorktreePath,
		readonly branch: Branch
	) {}
}

/** 폴더가 없어진 워크트리(git 이 prunable 로 적는다). 경로는 git 이 적어 둔 것이다 */
export class GoneWorktree {
	declare private readonly nominal: void;
	constructor(
		readonly folder: FolderName,
		readonly path: WorktreePath,
		readonly branch: Branch
	) {}
}

export type ListedWorktree = FoundWorktree | GoneWorktree;

// ---------- 작업 공간 목록의 항목 ----------

/** 열 수 있다. 이름은 폴더 이름이고 목록에서 하나뿐이다 */
export class OpenableWorkspace {
	declare private readonly nominal: void;
	constructor(
		readonly name: WorkspaceName,
		readonly path: WorktreePath,
		readonly branch: Branch
	) {}
}

/** 폴더 이름이 작업 공간 이름의 꼴(소문자·숫자·하이픈, 64자까지)이 아니다 */
export class MisnamedWorktree {
	declare private readonly nominal: void;
	constructor(
		readonly folder: FolderName,
		readonly path: WorktreePath,
		readonly branch: Branch
	) {}
}

/** 폴더 이름이 같은 워크트리가 둘 이상이다. 주소가 어느 폴더로 풀릴지 모호하므로 어느 것도 열지 않는다 */
export class DuplicateWorktree {
	declare private readonly nominal: void;
	constructor(
		readonly name: WorkspaceName,
		readonly path: WorktreePath,
		readonly branch: Branch
	) {}
}

/** 폴더가 없다 */
export class MissingWorktree {
	declare private readonly nominal: void;
	constructor(
		readonly folder: FolderName,
		readonly path: WorktreePath,
		readonly branch: Branch
	) {}
}

export type WorktreeEntry = OpenableWorkspace | MisnamedWorktree | DuplicateWorktree | MissingWorktree;
