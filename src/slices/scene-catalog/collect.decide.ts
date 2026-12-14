import {
	AmbiguousEntry,
	Catalog,
	CatalogRejected,
	ContentRoot,
	DuplicateSceneId,
	HubRoot,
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

// 폴더 하나를 장면으로 읽는다. 장면이 아니면(운영체제 파일, 쓰다 만 폴더, 이름 규칙 밖, 그리는 파일 없음) null.
const read = (root: HubRoot | ContentRoot, folder: SceneFolder): Found | null => {
	if (folder.name.isIgnored()) return null;
	const id = folder.name.toSceneId();
	if (id instanceof InvalidSceneId) return null;
	if (!folder.files.some((f) => f.isSceneDef())) return null;
	const hasSvelte = folder.files.some((f) => f.isSvelteEntry());
	const hasModule = folder.files.some((f) => f.isModuleEntry());
	if (hasSvelte && hasModule) return new AmbiguousEntry(id, folder.dir);
	if (!hasSvelte && !hasModule) return null;
	const previewFile = folder.files.find((f) => f.isPreview());
	const preview = previewFile === undefined ? new NoPreview() : new PreviewFile(folder.dir.file(previewFile));
	return new SceneEntry(id, root, folder.dir, hasSvelte ? new SvelteEntry() : new ModuleEntry(), preview);
};

const readAll = (root: HubRoot | ContentRoot, folders: readonly SceneFolder[]): Found[] => {
	const found: Found[] = [];
	for (const folder of folders) {
		const item = read(root, folder);
		if (item !== null) found.push(item);
	}
	return found;
};

/**
 * 두 뿌리의 폴더를 장면 목록으로 모은다. 장면 코드를 돌리지 않고 폴더 이름과 파일 이름만 본다.
 * 거절은 처음 하나에서 멈추지 않고 모두 모은다.
 */
export function collect(listing: RootListing): Catalog | CatalogRejected {
	const found = [...readAll(new HubRoot(), listing.hub), ...readAll(new ContentRoot(), listing.content)];
	const rejections: Rejection[] = [];
	const accepted: SceneEntry[] = [];
	const seen: Found[] = [];
	for (const item of found) {
		const earlier = seen.find((s) => s.id.equals(item.id));
		if (earlier === undefined) seen.push(item);
		else rejections.push(new DuplicateSceneId(item.id, earlier.dir, item.dir));
		if (item instanceof AmbiguousEntry) rejections.push(item);
		else accepted.push(item);
	}
	if (rejections.length > 0) return new CatalogRejected(rejections);
	return new Catalog(accepted.toSorted((a, b) => a.id.compareTo(b.id)));
}
