/** 만든 슬라이드를 지금 편집하는 덱에 넣는다. 원본 덱을 읽어 내용, 멈춤 지점, 노트, 맞춤을 그대로 가져온다. */
import { copySegments } from './edit.client.ts';
import { otherRatio, placeClip } from './editor-clipboard.client.ts';
import type { EditorActions, EditorPart, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { afterSelection, placeSegments, watchInsert } from './segment-list.client.ts';
import { READ_MS, readNow } from './segment-send.client.ts';
import { unchanged } from './slide-change.client.ts';
import type { Slide } from './slide-find.client.ts';

/** ratio는 비율이 달라 모양 그대로 놓았을 때 그 슬라이드와 원래 비율이다. 넣지 못했으면 까닭을 준다. 편집기가 이미 알렸으면 까닭이 없다 */
export type Inserted =
	| { ok: true; ratio: { ids: string[]; canvas: DeckJson['canvas'] } | null }
	| { ok: false; message?: string };

/**
 * 한 편집기에서 넣기를 기다리는 줄. 원본 덱은 저마다 바로 읽고, 놓는 것은 누른 차례대로 한다. 목록을 닫았다 다시 열어도 이어지게 목록이
 * 아니라 편집기마다 하나씩 두고, 기다리는 것이 없으면 버린다
 */
type Line = {
	/** 마지막에 선 것이 끝나는 때 */
	last: Promise<unknown>;
	waiting: number;
	/** 어느 슬라이드 뒤에 놓으라던 것 다음에 이제 무엇이 놓였는지 잇따라 적는다. null은 맨 앞이다 */
	placed: Map<string | null, string>;
	/** 넣으며 새 슬라이드로 간 때의 화면. 그대로면 다음 것도 새 슬라이드로 간다 */
	arrived: EditorView | null;
};
const lines = new WeakMap<EditorActions, Line>();

/** 기다리는 것을 다 넣거나 그만둘 때까지 기다린다 */
export async function insertsDone(actions: EditorActions): Promise<void> {
	for (let line = lines.get(actions); line; line = lines.get(actions)) await line.last;
}

/** 원본 덱의 지금 내용을 담는다. 읽지 못했거나 보고 고른 것과 다르면 넣지 않은 까닭을 준다 */
async function readSlide(slide: Slide, pressed: EditorView, request: typeof fetch) {
	const { id, deck: { id: from } } = slide;
	const { generation: { sceneMetas }, workspace } = pressed;
	// 이 덱의 슬라이드는 아직 저장하지 않은 지금 내용을 넣는다
	const origin = from === pressed.deck.id ? pressed :
		await readNow({ id: from, ...(workspace !== undefined && { workspace }) }, sceneMetas, AbortSignal.timeout(READ_MS), request);
	if (typeof origin === 'string') return '슬라이드가 든 덱을 읽지 못해 넣지 않았습니다. 다시 누르세요.';
	const copied = copySegments(origin.deck, [id]);
	if (!copied.ok) return '그 사이 삭제된 슬라이드라 넣지 않았습니다.';
	// 다른 덱이 그 파일 이름을 이어 쓸 수도 있다. 보고 고른 것과 다르면 넣지 않는다
	return origin === pressed || unchanged(slide, origin.deck) ? copied.clip : '그 사이 바뀐 슬라이드라 넣지 않았습니다. 새 모습을 보고 다시 누르세요.';
}

/**
 * at은 놓을 차례이고 없으면 지금 고른 슬라이드의 뒤다. 읽는 사이 덱이 바뀌면 그 자리 앞에 있던 슬라이드의 뒤에 놓고, 같은 자리에 먼저
 * 누른 것이 있으면 그 뒤에 놓는다. 읽는 사이 다른 일을 시작했으면 넣기만 하고 고른 슬라이드와 초점은 둔다. 목록에서 다른 것을 찾기
 * 시작한 것도 다른 일이고, 그것은 since가 가린다
 */
export function insertSlide(
	{ actions }: Pick<EditorPart, 'actions'>, slide: Slide, at?: number, request: typeof fetch = fetch, since = watchInsert()
): Promise<Inserted> {
	const pressed = actions.current();
	const before = pressed.deck.segments[(at ?? afterSelection(pressed)) - 1]?.id ?? null;
	const line = lines.get(actions) ?? { last: Promise.resolve(), waiting: 0, placed: new Map(), arrived: null };
	lines.set(actions, line);
	line.waiting++;
	const ahead = line.last;
	const read = readSlide(slide, pressed, request);

	/** 놓을 차례. 누른 뒤에 같은 자리에 놓인 것을 지난다. 그 자리 앞의 슬라이드가 사라졌으면 지금 고른 슬라이드의 뒤다 */
	function placeIn(view: EditorView) {
		const { segments } = view.deck;
		const where = (id: string | null) => id === null ? 0 : segments.findIndex((segment) => segment.id === id) + 1 || null;
		let key = before;
		let index = where(before);
		for (let next = line.placed.get(before); next !== undefined; next = line.placed.get(next)) {
			if (pressed.deck.segments.some(({ id }) => id === next)) break;
			const found = where(next);
			if (found !== null) [key, index] = [next, found];
		}
		return { key, index: index ?? afterSelection(view) };
	}

	async function put(): Promise<Inserted> {
		await ahead;
		const clip = await read;
		if (typeof clip === 'string') return { ok: false, message: clip };
		const view = actions.current();
		if (!view.writable) return { ok: false, message: '저장이 잠겨 넣지 않았습니다. 다시 누르세요.' };
		const { key, index } = placeIn(view);
		const op = placeClip(view.deck, clip, index, actions.freshId);
		if (since.untouched(view, pressed, line.arrived)) {
			if (!placeSegments(actions, op)) return { ok: false };
			line.arrived = actions.current();
		} else if (!actions.commit(op)) return { ok: false };
		line.placed.set(key, op.ids[0]);
		const ids = otherRatio(view.deck, op);
		return { ok: true, ratio: op.clip.canvas && ids.length ? { ids, canvas: op.clip.canvas } : null };
	}

	const done = put().finally(() => { if (!--line.waiting) lines.delete(actions); });
	line.last = done.catch(() => undefined);
	return done;
}
