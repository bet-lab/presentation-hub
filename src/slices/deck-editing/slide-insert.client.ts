/** 만든 슬라이드를 지금 편집하는 덱에 넣는다. 원본 덱을 읽어 내용, 멈춤 지점, 노트, 맞춤을 그대로 가져온다. */
import { copySegments } from './edit.client.ts';
import { otherRatio, placeClip } from './editor-clipboard.client.ts';
import type { EditorPart } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { afterSelection, placeSegments, stillAt } from './segment-list.client.ts';
import { READ_MS, readNow } from './segment-send.client.ts';
import { unchanged } from './slide-change.client.ts';
import type { Slide } from './slide-find.client.ts';

/** ratio는 비율이 달라 모양 그대로 놓았을 때 그 슬라이드와 원래 비율이다. 넣지 못했으면 까닭을 준다. 편집기가 이미 알렸으면 까닭이 없다 */
export type Inserted =
	| { ok: true; ratio: { ids: string[]; canvas: DeckJson['canvas'] } | null }
	| { ok: false; message?: string };

/**
 * at은 놓을 차례이고 없으면 지금 고른 슬라이드의 뒤다. 읽는 사이 덱이 바뀌면 그 자리 앞에 있던 슬라이드의 뒤에 놓는다. 읽는 사이 다른
 * 일을 시작했으면 넣기만 하고 고른 슬라이드와 초점은 둔다. 검색 칸에서 Enter로 넣고 그 칸에 그대로 있는 것은 다른 일이 아니다
 */
export async function insertSlide(
	{ actions }: Pick<EditorPart, 'actions'>, slide: Slide, at?: number, request: typeof fetch = fetch
): Promise<Inserted> {
	const { id, deck: { id: from } } = slide;
	const pressed = actions.current();
	const held = document.activeElement;
	const { generation: { sceneMetas }, workspace } = pressed;
	const index = at ?? afterSelection(pressed);
	const before = pressed.deck.segments[index - 1]?.id;
	// 이 덱의 슬라이드는 아직 저장하지 않은 지금 내용을 넣는다
	const origin = from === pressed.deck.id ? pressed :
		await readNow({ id: from, ...(workspace !== undefined && { workspace }) }, sceneMetas, AbortSignal.timeout(READ_MS), request);
	if (typeof origin === 'string') return { ok: false, message: '슬라이드가 든 덱을 읽지 못해 넣지 않았습니다. 다시 누르세요.' };
	const copied = copySegments(origin.deck, [id]);
	if (!copied.ok) return { ok: false, message: '그 사이 삭제된 슬라이드라 넣지 않았습니다.' };
	// 다른 덱이 그 파일 이름을 이어 쓸 수도 있다. 보고 고른 것과 다르면 넣지 않는다
	if (origin !== pressed && !unchanged(slide, origin.deck)) {
		return { ok: false, message: '그 사이 바뀐 슬라이드라 넣지 않았습니다. 새 모습을 보고 다시 누르세요.' };
	}
	const view = actions.current();
	if (!view.writable) return { ok: false, message: '저장이 잠겨 넣지 않았습니다. 다시 누르세요.' };
	const found = view.deck.segments.findIndex((segment) => segment.id === before);
	const op = placeClip(view.deck, copied.clip, index === 0 ? 0 : found < 0 ? afterSelection(view) : found + 1, actions.freshId);
	if (!(stillAt(held, view, pressed) ? placeSegments(actions, op) : actions.commit(op))) return { ok: false };
	const ids = otherRatio(view.deck, op);
	return { ok: true, ratio: op.clip.canvas && ids.length ? { ids, canvas: op.clip.canvas } : null };
}
