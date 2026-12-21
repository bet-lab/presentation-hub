import type { SceneId } from './scene-id.values.ts';
import type { FileName, FilePath, FolderName, FolderPath } from './scene-path.values.ts';

// ---------- 훑은 결과(collect 의 입력) ----------

/** 장면 뿌리 안의 폴더 하나와 그 안의 파일 이름들 */
export class SceneFolder {
	declare private readonly nominal: void;
	constructor(
		readonly name: FolderName,
		readonly dir: FolderPath,
		readonly files: readonly FileName[]
	) {}
}

/** 두 장면 뿌리를 훑은 결과. 없는 뿌리는 빈 것이다. */
export class RootListing {
	declare private readonly nominal: void;
	constructor(
		readonly hub: readonly SceneFolder[],
		readonly content: readonly SceneFolder[]
	) {}
}

export class IgnoredFolder {
	declare private readonly nominal: void;
	constructor(readonly root: HubRoot | ContentRoot, readonly name: FolderName) {}
}

export class InvalidFolderId {
	declare private readonly nominal: void;
	constructor(readonly root: HubRoot | ContentRoot, readonly name: FolderName) {}
}

export class MissingDefinition {
	declare private readonly nominal: void;
	constructor(readonly root: HubRoot | ContentRoot, readonly name: FolderName) {}
}

export class MissingEntry {
	declare private readonly nominal: void;
	constructor(readonly root: HubRoot | ContentRoot, readonly name: FolderName) {}
}

export type SkippedFolder = IgnoredFolder | InvalidFolderId | MissingDefinition | MissingEntry;

// ---------- 장면이 속한 뿌리 ----------

export class HubRoot {
	declare private readonly nominal: void;
}

export class ContentRoot {
	declare private readonly nominal: void;
}

// ---------- 장면을 그리는 파일 ----------

/** Scene.svelte 로 그리는 장면 */
export class SvelteEntry {
	declare private readonly nominal: void;
}

/** mount.ts 로 그리는 장면 */
export class ModuleEntry {
	declare private readonly nominal: void;
}

export class PreviewFile {
	declare private readonly nominal: void;
	constructor(readonly path: FilePath) {}
}

export class NoPreview {
	declare private readonly nominal: void;
}

// ---------- 목록 ----------

export class SceneEntry {
	declare private readonly nominal: void;
	constructor(
		readonly id: SceneId,
		readonly root: HubRoot | ContentRoot,
		readonly dir: FolderPath,
		readonly entry: SvelteEntry | ModuleEntry,
		readonly preview: PreviewFile | NoPreview
	) {}
}

export class Catalog {
	declare private readonly nominal: void;
	constructor(readonly scenes: readonly SceneEntry[], readonly skipped: readonly SkippedFolder[]) {}
}

// ---------- 거절 ----------

/** 두 뿌리에 같은 id 가 있다 */
export class DuplicateSceneId {
	declare private readonly nominal: void;
	constructor(
		readonly id: SceneId,
		readonly first: FolderPath,
		readonly second: FolderPath
	) {}
}

/** Scene.svelte 와 mount.ts 가 함께 있어 어느 쪽이 장면인지 알 수 없다 */
export class AmbiguousEntry {
	declare private readonly nominal: void;
	constructor(
		readonly id: SceneId,
		readonly dir: FolderPath
	) {}
}

export type Rejection = DuplicateSceneId | AmbiguousEntry;

/** 거절을 모두 담는다. 하나만 고치고 다시 돌리는 일을 줄인다. */
export class CatalogRejected {
	declare private readonly nominal: void;
	constructor(readonly rejections: readonly Rejection[], readonly skipped: readonly SkippedFolder[]) {}
}
