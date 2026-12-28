/** 한 커밋의 덱·최종본·라이브러리·요청과 저장 전에 연 발표, 지금 세대에서, 어디에서도 쓰지 않는 장면을 가린다. */
import { scanCommittedScenes } from './scan.server.ts';
import { type SceneLink, type SceneUse, sceneUses, unusedScenes } from './unused-scenes.wire.ts';

type SourceFile = { path: string; bytes: Uint8Array };
type Files = {
	paths: readonly string[]; decks: readonly SourceFile[]; finals: readonly SourceFile[]; library: readonly SourceFile[];
	/** 저장이 끝나지 않은 덱으로 연 발표의 덱이다. 커밋에는 없다. */
	presents: readonly SourceFile[];
};
type Requests = Parameters<typeof sceneUses>[0]['requests'];
type Ports = {
	hubScenes: string;
	/** 장면마다 그리는 데 필요한 다른 장면이다. 세대가 아직 이 파일들의 것이 아니면 null이다. */
	links(paths: readonly string[]): Promise<readonly SceneLink[] | null>;
	/** 라이브러리의 항목, 묶음, 메모가 쓰는 장면이다. */
	library(files: readonly SourceFile[]): { ok: true; uses: readonly SceneUse[] } | { ok: false; path: string };
};
/** unread는 읽지 못한 파일이다. null이면 지금 세대가 아직 이 판의 것이 아니다. */
type Found = { ok: false; unread: string | null } | { ok: true } & ReturnType<typeof unusedScenes>;

/** 커밋의 파일 목록에서 내용 저장소의 장면으로 치는 폴더의 id다. 진입점이 없거나 이름이 장면의 꼴이 아닌 폴더는 빠진다. 목록을 지을 수 없으면 null이다. */
export async function contentScenes(hubScenes: string, paths: readonly string[]): Promise<string[] | null> {
	const scanned = await scanCommittedScenes(hubScenes, paths);
	return scanned.ok ? scanned.list.scenes.flatMap(({ id, root }) => root === 'content' ? [id] : []) : null;
}

/** 세대가 모르는 장면이 하나라도 있으면 그것이 무엇을 불러 쓰는지 알 수 없으므로 아직 가리지 않는다. */
export async function readUnusedScenes({ paths, decks, finals, library, presents }: Files, requests: Requests, ports: Ports): Promise<Found> {
	const sources = ports.library(library);
	const uses = sources.ok ? sceneUses({ decks, finals, presents, requests, library: sources.uses }) : sources;
	if (!uses.ok) return { ok: false, unread: uses.path };
	const [content, known] = [await contentScenes(ports.hubScenes, paths), await ports.links(paths)];
	const ids = new Set(known?.map(({ id }) => id));
	if (!content || !known || content.some((id) => !ids.has(id))) return { ok: false, unread: null };
	return { ok: true, ...unusedScenes(content, known, uses.uses) };
}
