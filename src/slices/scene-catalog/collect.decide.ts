import {
	AmbiguousEntry,
	Catalog,
	CatalogRejected,
	ContentRoot,
	DuplicateSceneId,
	HubRoot,
	IgnoredFolder,
	InvalidFolderId,
	MissingDefinition,
	MissingEntry,
	type SkippedFolder,
	ModuleEntry,
	NoPreview,
	PreviewFile,
	SceneEntry,
	SvelteEntry,
	type Rejection,
	type RootListing,
	type SceneFolder
} from './catalog.model.ts';
import { InvalidSceneId } from './scene-id.values.ts';

type Found = SceneEntry | AmbiguousEntry;

// 읽지 않은 폴더도 어느 뿌리에서 왜 빠졌는지 남긴다.
const read = (root: HubRoot | ContentRoot, folder: SceneFolder): Found | SkippedFolder => {
	if (folder.name.isIgnored()) return new IgnoredFolder(root, folder.name);
	const id = folder.name.toSceneId();
	if (id instanceof InvalidSceneId) return new InvalidFolderId(root, folder.name);
	if (!folder.files.some((f) => f.isSceneDef())) return new MissingDefinition(root, folder.name);
	const hasSvelte = folder.files.some((f) => f.isSvelteEntry());
	const hasModule = folder.files.some((f) => f.isModuleEntry());
	if (hasSvelte && hasModule) return new AmbiguousEntry(id, folder.dir);
	if (!hasSvelte && !hasModule) return new MissingEntry(root, folder.name);
	const previewFile = folder.files.find((f) => f.isPreview());
	const preview = previewFile === undefined ? new NoPreview() : new PreviewFile(folder.dir.file(previewFile));
	return new SceneEntry(id, root, folder.dir, hasSvelte ? new SvelteEntry() : new ModuleEntry(), preview);
};

/**
 * 두 뿌리의 폴더를 장면 목록으로 모은다. 장면 코드를 돌리지 않고 폴더 이름과 파일 이름만 본다.
 * 거절은 처음 하나에서 멈추지 않고 모두 모은다.
 */
export function collect(listing: RootListing): Catalog | CatalogRejected {
	const found = [
		...listing.hub.map((folder) => read(new HubRoot(), folder)),
		...listing.content.map((folder) => read(new ContentRoot(), folder))
	];
	const skipped: SkippedFolder[] = [];
	const rejections: Rejection[] = [];
	const accepted: SceneEntry[] = [];
	const seen: Found[] = [];
	for (const item of found) {
		if (!(item instanceof SceneEntry || item instanceof AmbiguousEntry)) {
			skipped.push(item);
			continue;
		}
		const earlier = seen.find((s) => s.id.equals(item.id));
		if (earlier === undefined) seen.push(item);
		else rejections.push(new DuplicateSceneId(item.id, earlier.dir, item.dir));
		if (item instanceof AmbiguousEntry) rejections.push(item);
		else accepted.push(item);
	}
	if (rejections.length > 0) return new CatalogRejected(rejections, skipped);
	return new Catalog(accepted.toSorted((a, b) => a.id.compareTo(b.id)), skipped);
}
