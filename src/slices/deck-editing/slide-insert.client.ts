/** 만든 슬라이드를 지금 편집하는 덱에 넣는다. 원본 덱을 읽어 내용, 멈춤 지점, 노트, 맞춤을 그대로 가져온다. */
import { copySegments } from './edit.client.ts';
import { otherRatio, placeClip } from './editor-clipboard.client.ts';
import type { EditorActions, EditorPart, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { afterSelection, placeSegments, watchInsert, type InsertWatch } from './segment-list.client.ts';
import { READ_MS, readNow } from './segment-send.client.ts';
import { unchanged } from './slide-change.client.ts';
import type { Slide } from './slide-find.client.ts';

/** index는 놓인 차례다. ratio는 비율이 달라 모양 그대로 놓았을 때 그 슬라이드와 원래 비율이다. 넣지 못했으면 까닭을 준다. 편집기가 이미 알렸으면 까닭이 없다 */
export type Inserted =
	| { ok: true; index: number; ratio: { ids: string[]; canvas: DeckJson['canvas'] } | null }
	| { ok: false; message?: string };

/** 기다리는 것 하나. 같은 것을 같은 자리에 또 누르면 새로 넣지 않고, 마지막에 누른 때를 기준으로 삼는다 */
type Waiting = { acts: number; since: InsertWatch; read: ReturnType<typeof readSlide>; done: Promise<Inserted> };
/**
 * 한 편집기에서 만든 슬라이드를 넣는 줄. 원본 덱은 저마다 바로 읽고, 놓는 것은 누른 차례대로 한다. 목록을 닫았다 다시 열어도 이어지게
 * 목록이 아니라 편집기마다 하나씩 둔다
 */
type Line = {
	waiting: Map<string, Waiting>;
	/** 어느 슬라이드 뒤에 놓으라던 것 다음에 무엇을 놓았는지와, 놓은 때의 acts. null은 맨 앞이다 */
	placed: Map<string | null, { id: string; acts: number }>;
	/** 넣으며 이 줄이 스스로 올린 acts. 앞의 값에서 뒤의 값으로 이어진다 */
	own: Map<number, number>;
};
const lines = new WeakMap<EditorActions, Line>();

/** 기다리는 것을 다 넣거나 그만둘 때까지 기다린다 */
export async function insertsDone(actions: EditorActions): Promise<void> {
	const line = lines.get(actions);
	while (line?.waiting.size) await Promise.allSettled([...line.waiting.values()].map(({ done }) => done));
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
	const line = lines.get(actions) ?? { waiting: new Map(), placed: new Map(), own: new Map() };
	lines.set(actions, line);
	const key = slide.key + '\0' + (before ?? '');
	const again = line.waiting.get(key);
	if (again) {
		Object.assign(again, { acts: pressed.acts, since });
		// 그사이 고친 이 덱의 슬라이드는 다시 누른 때의 내용을 넣는다
		if (slide.deck.id === pressed.deck.id) again.read = readSlide(slide, pressed, request);
		return again.done;
	}
	if (!line.waiting.size) {
		line.own.clear();
		// 앞서 넣은 뒤에 사용자가 다른 것을 골랐거나 고쳤으면 그 자리와 이어지지 않는다
		if ([...line.placed.values()].some(({ acts }) => acts !== pressed.acts)) line.placed.clear();
	}
	const ahead = [...line.waiting.values()].at(-1)?.done;

	/** 놓을 차례와 그 앞의 슬라이드. 앞의 슬라이드가 사라졌으면 지금 고른 슬라이드의 뒤다 */
	function placeIn(view: EditorView) {
		const { segments } = view.deck;
		const where = (id: string | null) => id === null ? 0 : segments.findIndex((segment) => segment.id === id) + 1 || null;
		let key = before;
		let index = where(before);
		for (let next = line.placed.get(before); next; next = line.placed.get(next.id)) {
			const { id, acts } = next;
			// 누른 뒤에 놓인 것은 지난다. 누를 때 이미 있던 것은 그 자리를 손으로 가리키지 않았고 그 뒤로 다른 일도 하지 않았을 때만 지난다
			if (pressed.deck.segments.some((segment) => segment.id === id) && (at !== undefined || acts !== pressed.acts)) break;
			const found = where(id);
			if (found !== null) [key, index] = [id, found];
		}
		return { key, index: index ?? afterSelection(view) };
	}

	async function put(): Promise<Inserted> {
		await ahead?.catch(() => undefined);
		const clip = await entry.read;
		if (typeof clip === 'string') return { ok: false, message: clip };
		const view = actions.current();
		if (!view.writable) return { ok: false, message: '저장이 잠겨 넣지 않았습니다. 다시 누르세요.' };
		const { key, index } = placeIn(view);
		const op = placeClip(view.deck, clip, index, actions.freshId);
		let { acts } = entry;
		for (let next = line.own.get(acts); next !== undefined; next = line.own.get(acts)) acts = next;
		if (!(entry.since.untouched(view, { ...pressed, acts }) ? placeSegments(actions, op) : actions.commit(op))) return { ok: false };
		const now = actions.current().acts;
		if (now !== view.acts) line.own.set(view.acts, now);
		line.placed.set(key, { id: op.ids[0], acts: now });
		const ids = otherRatio(view.deck, op);
		return { ok: true, index, ratio: op.clip.canvas && ids.length ? { ids, canvas: op.clip.canvas } : null };
	}

	const entry: Waiting = { acts: pressed.acts, since, read: readSlide(slide, pressed, request), done: Promise.resolve({ ok: false }) };
	entry.done = put().finally(() => { line.waiting.delete(key); });
	line.waiting.set(key, entry);
	return entry.done;
}
