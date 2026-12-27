/** 한 커밋의 덱·최종본·요청과 지금 세대에서, 어디에서도 쓰지 않는 장면을 가린다. */
import { scanCommittedScenes } from './scan.server.ts';
import { type SceneLink, sceneUses, unusedScenes } from './unused-scenes.wire.ts';

type SourceFile = { path: string; bytes: Uint8Array };
type Files = { paths: readonly string[]; decks: readonly SourceFile[]; finals: readonly SourceFile[] };
type Rows = Parameters<typeof sceneUses>[0]['requests'];
type Ports = {
	hubScenes: string;
	/** 장면마다 그리는 데 필요한 다른 장면이다. 세대가 아직 이 파일들의 것이 아니면 null이다. */
	links(paths: readonly string[]): Promise<readonly SceneLink[] | null>;
};
type Found = { ok: false; message: string } | { ok: true } & ReturnType<typeof unusedScenes>;

/** 세대가 모르는 장면이 하나라도 있으면 그것이 무엇을 불러 쓰는지 알 수 없으므로 아직 가리지 않는다. message는 화면이 그대로 보인다. */
export async function readUnusedScenes({ paths, decks, finals }: Files, requests: Rows, { hubScenes, links }: Ports): Promise<Found> {
	const uses = sceneUses({ decks, finals, requests });
	if (!uses.ok) return { ok: false, message: '읽지 못한 덱이 있어 쓰지 않는 슬라이드를 가리지 못했습니다: ' + uses.path };
	const [scanned, known] = [await scanCommittedScenes(hubScenes, paths), await links(paths)];
	const content = scanned.ok ? scanned.list.scenes.flatMap(({ id, root }) => root === 'content' ? [id] : []) : null;
	if (!content || !known || content.some((id) => !known.some((link) => link.id === id))) {
		return { ok: false, message: '지금 내용의 빌드가 끝나지 않아 쓰지 않는 슬라이드를 아직 가리지 못했습니다.' };
	}
	return { ok: true, ...unusedScenes(content, known, uses.uses) };
}
