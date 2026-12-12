// 경계. 훑은 글자(폴더·파일 이름과 경로)를 도메인 값으로 읽고, 목록과 거절을 브라우저로 가는 JSON 과 글로 쓴다.
import {
	AmbiguousEntry,
	Catalog,
	CatalogRejected,
	ContentRoot,
	DuplicateSceneId,
	HubRoot,
	InvalidListing,
	ModuleEntry,
	NoPreview,
	PreviewFile,
	RootListing,
	SceneFolder,
	SvelteEntry,
	type Rejection,
	type SceneEntry
} from './catalog.model.ts';
import { collect } from './collect.decide.ts';
import { FileName, FolderName, FolderPath, InvalidName, InvalidPath } from './scene-path.values.ts';

// ---------- 들어오는 꼴: 훑은 결과 ----------

export type RawFolder = { name: string; dir: string; files: string[] };
export type RawListing = { hub: RawFolder[]; content: RawFolder[] };

// ---------- 나가는 꼴: 브라우저에 실릴 수 있는 JSON ----------

export type SceneListJson = {
	scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module'; preview: string | null }[];
};
export type ScanResult = { ok: true; list: SceneListJson } | { ok: false; errors: string[] };

const readFolder = (raw: RawFolder): SceneFolder | InvalidListing => {
	const name = FolderName.parse(raw.name);
	const dir = FolderPath.parse(raw.dir);
	if (name instanceof InvalidName || dir instanceof InvalidPath) return new InvalidListing();
	const files: FileName[] = [];
	for (const rawFile of raw.files) {
		const file = FileName.parse(rawFile);
		if (file instanceof InvalidName) return new InvalidListing();
		files.push(file);
	}
	return new SceneFolder(name, dir, files);
};

const readFolders = (raws: readonly RawFolder[]): SceneFolder[] | InvalidListing => {
	const folders: SceneFolder[] = [];
	for (const raw of raws) {
		const folder = readFolder(raw);
		if (folder instanceof InvalidListing) return folder;
		folders.push(folder);
	}
	return folders;
};

/** 훑은 글자를 도메인 값으로 읽는다. 읽을 수 없는 항목이 하나라도 있으면 거절한다. */
export function parseListing(raw: RawListing): RootListing | InvalidListing {
	const hub = readFolders(raw.hub);
	const content = readFolders(raw.content);
	if (hub instanceof InvalidListing || content instanceof InvalidListing) return new InvalidListing();
	return new RootListing(hub, content);
}

const rootName = (root: SceneEntry['root']): 'hub' | 'content' => {
	if (root instanceof HubRoot) return 'hub';
	if (root instanceof ContentRoot) return 'content';
	const unreachable: never = root;
	return unreachable;
};

const entryName = (entry: SceneEntry['entry']): 'svelte' | 'module' => {
	if (entry instanceof SvelteEntry) return 'svelte';
	if (entry instanceof ModuleEntry) return 'module';
	const unreachable: never = entry;
	return unreachable;
};

const previewPath = (preview: SceneEntry['preview']): string | null => {
	if (preview instanceof PreviewFile) return preview.path.text;
	if (preview instanceof NoPreview) return null;
	const unreachable: never = preview;
	return unreachable;
};

const sceneJson = (scene: SceneEntry): SceneListJson['scenes'][number] => ({
	id: scene.id.text,
	root: rootName(scene.root),
	dir: scene.dir.text,
	entry: entryName(scene.entry),
	preview: previewPath(scene.preview)
});

const rejectionText = (rejection: Rejection): string => {
	if (rejection instanceof DuplicateSceneId) {
		return `장면 id 가 두 곳에 있다: ${rejection.id.text}\n  ${rejection.first.text}\n  ${rejection.second.text}`;
	}
	if (rejection instanceof AmbiguousEntry) {
		return `Scene.svelte 와 mount.ts 가 함께 있다. 하나만 둔다: ${rejection.id.text}\n  ${rejection.dir.text}`;
	}
	const unreachable: never = rejection;
	return unreachable;
};

/** 훑은 결과를 목록 JSON 으로, 거절이면 모든 거절을 글로 돌려준다. */
export function toScanResult(raw: RawListing): ScanResult {
	const listing = parseListing(raw);
	if (listing instanceof InvalidListing) return { ok: false, errors: ['장면 폴더를 읽을 수 없는 항목이 있다'] };
	const result = collect(listing);
	if (result instanceof Catalog) return { ok: true, list: { scenes: result.scenes.map(sceneJson) } };
	if (result instanceof CatalogRejected) return { ok: false, errors: result.rejections.map(rejectionText) };
	const unreachable: never = result;
	return unreachable;
}
