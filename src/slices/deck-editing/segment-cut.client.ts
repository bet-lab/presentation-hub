/**
 * 고른 구간을 클립보드에 담고 원본에서 지운다. 단축키와 메뉴가 함께 쓴다.
 * 이 탭에서 넣은 그림은 이 덱을 저장할 때 서버에 올라간다. 그 전에 원본을 지우면 저장에서 그림이 빠져 붙인 곳에서도 잃으므로,
 * 그런 그림이 든 구간은 담기만 하고 저장을 확인한 뒤에 지운다.
 */
import { tick } from 'svelte';
import { clipChosen, type Clipped, type Taken } from './editor-clipboard.client.ts';
import type { EditorActions, EditorPart } from './editor.client.ts';
import { canonical } from './edit.values.ts';
import type { EditJson } from './edit.client.ts';
import type { DeckJson } from './format.wire.ts';
import { isJsonObject } from './props.values.ts';
import { removeSelection, untouched } from './segment-list.client.ts';
import { WRITE_MS } from './segment-send.client.ts';

/** 클립보드가 바뀔 때 창에 오는 이벤트. detail은 담기 시작하고 마친 시각(ms)이다. 다른 탭에서 바꾼 것은 허브 틀이 전하며 늦게 올 수 있다 */
const CHANGED = 'hub-clipboard';
type Span = { from: number; to: number };

/** 업데이트 전후에 연 탭끼리는 형식이 다를 수 있다. 시각을 읽지 못하면 잘라낸 것이 밀려난 것으로 보아 구간을 남긴다 */
function spanOf(event: Event): Span {
	const detail: unknown = event instanceof CustomEvent ? event.detail : null;
	return isJsonObject(detail) && typeof detail.from === 'number' && typeof detail.to === 'number' ?
		{ from: detail.from, to: detail.to } : { from: 0, to: Date.now() };
}

/** 클립보드에 마지막으로 담긴 글과, 이 탭이 잘라내려고 담았으면 그 구간. at은 담기 시작한 때다. 저장을 기다리는 동안 허브의 다른 화면이 바꿨으면 빈 글이다 */
const latest = new WeakMap<EditorActions, { text: string; cut: readonly string[]; at: number }>();

/** since에 담은 것을 밀어낸 알림만 전한다. 그보다 먼저 담기를 마친 것은 이미 밀려난 것이다 */
function onReplaced(since: () => number, run: (span: Span) => void, signal: AbortSignal) {
	window.addEventListener(CHANGED, (event) => {
		const span = spanOf(event);
		if (span.to >= since()) run(span);
	}, { signal });
}

/** 담은 것을 적고, 앞서 잘라내고 기다리는 이 탭과 다른 탭에 알린다 */
export function remember(actions: EditorActions, text: string, cut: readonly string[], at = Date.now()) {
	const span: Span = { from: at, to: Date.now() };
	window.dispatchEvent(new CustomEvent(CHANGED, { detail: span }));
	latest.set(actions, { text, cut, at });
}

const REPLACED = '그사이 클립보드에 다른 것을 담아 앞서 잘라내려던 슬라이드는 삭제하지 않았습니다. 다시 잘라내세요.';

const contentOf = ({ segments }: DeckJson, ids: readonly string[]) => canonical(segments.filter(({ id }) => ids.includes(id)));

/**
 * 지운 뒤에도 늦게 오는 알림을 듣는다. 다른 탭의 알림은 저장의 답과 차례가 정해져 있지 않다. 잘라낸 뒤 지우기 전에 담은 것이면 클립보드에
 * 잘라낸 것이 없으므로 되살리고 revoked를 부른다. 뒤에 고친 것이 있으면 그 편집은 두고 되살리는 법만 알린다.
 */
function watchLate(cutAt: number, actions: EditorActions, op: EditJson, revoked: () => void) {
	const removed = Date.now();
	const events = new AbortController();
	const { signal } = events;
	const timer = setTimeout(() => events.abort(), WRITE_MS);
	onReplaced(() => cutAt, ({ from }) => {
		if (from > removed) return;
		clearTimeout(timer);
		events.abort();
		if (!actions.stands(op)) return;
		revoked();
		actions.notify(actions.takeBack(op) ? REPLACED : '잘라낸 슬라이드가 클립보드에 남아 있지 않습니다. 필요하면 되돌리기로 되살리세요.');
	}, signal);
}

/**
 * 그림의 저장을 확인한 뒤 누를 때의 구간만 지운다. 그사이 사용자가 한 일을 되돌리거나 덮지 않게, 담은 것과 달라졌거나 지금 다루고 있는
 * 구간이면 두고 까닭을 알린다. 지웠으면 true다. 탭을 닫은 뒤에는 지우지도 알리지도 않는다.
 */
async function removeStored(
	{ view, actions }: EditorPart, { text, unsaved }: Taken, saving: () => () => void, revoked: () => void
): Promise<boolean> {
	const ids = view.chosen;
	const done = saving();
	const waiting = new AbortController();
	const lastAt = () => latest.get(actions)?.at ?? 0;
	onReplaced(lastAt, ({ to }) => { latest.set(actions, { text: '', cut: [], at: to }); }, waiting.signal);
	const saved = await actions.saved(AbortSignal.timeout(WRITE_MS), unsaved);
	waiting.abort();
	done();
	const kept = (why: string) => {
		actions.notify(why);
		return false;
	};
	if (!saved) {
		return kept('새로 넣은 그림이나 영상을 저장하지 못해 슬라이드를 삭제하지 않았습니다. ' + (actions.saveProblem?.() ?? '저장이 끝난 뒤 다시 잘라내세요.'));
	}
	const last = latest.get(actions);
	if (last && last.text !== text) {
		// 고친 뒤 다시 잘라냈으면 뒤의 잘라내기가 지운다.
		return ids.every((id) => last.cut.includes(id)) ? false : kept(REPLACED);
	}
	const now = actions.current();
	if (now.peek) return kept('이력을 보고 있어 슬라이드를 삭제하지 않았습니다. 지금 덱으로 돌아와 다시 잘라내세요.');
	const left = ids.filter((id) => now.deck.segments.some((row) => row.id === id));
	if (!left.length) return false;
	if (!now.writable) return kept('저장이 잠겨 슬라이드를 삭제하지 않았습니다. 다시 잘라내세요.');
	if (contentOf(now.deck, left) !== contentOf(view.deck, left)) return kept('그사이 슬라이드가 바뀌어 삭제하지 않았습니다. 다시 잘라내세요.');
	// 지금 보는 구간에서 쓰던 글이나 찍던 핀이 함께 사라지지 않게 한다.
	const busy = !!document.querySelector('[data-lifted],[data-pin-active]') || !untouched(now, now);
	if (busy && now.segment && left.includes(now.segment.id)) return kept('그사이 다른 작업을 시작해 슬라이드를 삭제하지 않았습니다. 다시 잘라내세요.');
	const op = removeSelection({ view: now, actions }, left, !untouched(now, view));
	if (op) watchLate(lastAt(), actions, op, revoked);
	return op !== null;
}

/** 클립보드에 담은 구간을 지우고 clipped를 부른다. 매체가 모두 서버에 있으면 기다리지 않는다. 지운 것을 되살렸으면 null로 다시 부른다. */
export function cutChosen(part: EditorPart, taken: Taken, saving: () => () => void, clipped: (result: Clipped | null) => void) {
	if (!taken.unsaved.length) {
		if (removeSelection(part)) clipped(taken);
		return;
	}
	void removeStored(part, taken, saving, () => clipped(null)).then((removed) => { if (removed) clipped(taken); });
}

/**
 * 메뉴에서 담는다. 클립보드에 다 쓴 것을 확인한 뒤에만 지운다. 그사이 덱이 바뀌었으면 담은 것과 달라졌을 수 있어 지우지 않는다.
 * 클립보드에 쓰지 못했으면 그 까닭을 돌려준다. 담을 수 없는 구간이면 편집기의 안내로 알린다.
 * 지웠다가 클립보드가 먼저 바뀐 것을 뒤늦게 알아 되살렸으면 revoked를 부른다.
 */
export async function clipSelection(
	{ view, actions }: EditorPart, cut: boolean, saving: () => () => void = () => () => undefined, revoked: () => void = () => undefined
): Promise<Clipped | string | null> {
	const clipped = view.writable || !cut ? clipChosen(view, cut, actions.unstored) : null;
	if (typeof clipped === 'string') actions.notify(clipped);
	if (!clipped || typeof clipped === 'string') return null;
	const at = Date.now();
	try {
		await navigator.clipboard.writeText(clipped.text);
	} catch {
		return cut ? '클립보드에 담지 못해 슬라이드를 삭제하지 않았습니다.' : '클립보드에 담지 못했습니다.';
	}
	remember(actions, clipped.text, cut ? view.chosen : [], at);
	// 클립보드가 곧바로 답하면 명령을 고른 메뉴가 화면에는 아직 열려 있다. 닫힌 것을 그린 뒤에 다른 일을 시작했는지 본다.
	await tick();
	if (cut && clipped.unsaved.length) return await removeStored({ view, actions }, clipped, saving, revoked) ? clipped : null;
	const now = actions.current();
	if (cut && (now.deck !== view.deck || !removeSelection({ view: now, actions }, view.chosen, !untouched(now, view)))) {
		return { message: `슬라이드 ${view.chosen.length}장을 복사했습니다. 그사이 덱이 바뀌어 삭제하지는 않았습니다.`, all: null };
	}
	return clipped;
}
