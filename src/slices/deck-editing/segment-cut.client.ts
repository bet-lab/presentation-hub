/**
 * 고른 구간을 클립보드에 담고 원본에서 지운다. 단축키와 메뉴가 함께 쓴다.
 * 이 탭에서 넣은 그림은 이 덱을 저장할 때 서버에 올라간다. 그 전에 원본을 지우면 저장에서 그림이 빠져 붙인 곳에서도 잃으므로,
 * 그런 그림이 든 구간은 원본과 클립보드를 그대로 두고 저장을 기다린 뒤, 클립보드에 쓰고 이어서 지운다.
 */
import { tick } from 'svelte';
import { clipChosen, type Clipped, type Taken } from './editor-clipboard.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { removeSelection, untouched } from './segment-list.client.ts';
import { WRITE_MS } from './segment-send.client.ts';

/** 이 탭에서 클립보드에 담은 횟수. 기다리는 잘라내기가 나중에 담은 것을 덮지 않게 한다 */
let copies = 0;
export const copied = () => ++copies;

/** 저장을 기다리는 잘라내기 가운데 마지막 것을 누를 때의 화면 */
let waiting: EditorView | null = null;

/** 누른 때의 초점이 그대로인지 답할 함수. 메뉴에서 시켰으면 메뉴가 닫히며 초점을 돌려준 자리와 견준다 */
function watchFocus(signal: AbortSignal) {
	let at = document.activeElement;
	if (at?.closest('[role="menu"]')) {
		at = null;
		document.addEventListener('focusin', () => { at = document.activeElement; }, { once: true, signal });
	}
	return () => at === null || document.activeElement === at;
}

/** 그림의 저장을 기다려 저장된 그림으로 다시 담은 글과 그때의 화면. 저장하지 못했거나 사용자가 다른 일을 시작했으면 알리고 null이다 */
async function whenStored({ view, actions }: EditorPart, saving: () => () => void): Promise<{ view: EditorView; taken: Taken } | null> {
	const done = saving();
	const mine = copied();
	const events = new AbortController();
	const focused = watchFocus(events.signal);
	/** 글을 골라 복사했다. 구간을 담는 단축키는 처리기가 먼저 받아 스스로 센다 */
	const text = (event: Event) => { if (!event.defaultPrevented) copied(); };
	for (const type of ['copy', 'cut']) window.addEventListener(type, text, { signal: events.signal });
	// 다른 탭이나 앱에서 담은 것은 알 수 없다. 창을 떠났다가 돌아왔으면 그것을 덮지 않게 담은 것으로 센다.
	window.addEventListener('blur', copied, { signal: events.signal });
	waiting = view;
	const saved = await actions.saved(AbortSignal.timeout(WRITE_MS));
	const now = actions.current();
	const still = copies === mine && focused() && now.writable && now.deck === view.deck && untouched(now, view);
	events.abort();
	done();
	const again = waiting !== view && view.chosen.every((id) => waiting?.chosen.includes(id));
	if (waiting === view) waiting = null;
	// 고친 뒤 다시 잘라냈으면 뒤의 잘라내기가 이어서 한다.
	if (again) return null;
	const taken = saved && still ? clipChosen(now, true, actions.unstored) : null;
	if (taken && typeof taken !== 'string' && !taken.unsaved.length) return { view: now, taken };
	(actions.tell ?? actions.notify)(saved ? '그사이 다른 작업을 해서 슬라이드를 잘라내지 않았습니다. 그림은 저장했으니 다시 잘라내세요.' :
		'그림을 저장하지 못해 슬라이드를 잘라내지 않았습니다. ' + (actions.saveProblem?.() ?? '저장이 끝난 뒤 다시 잘라내세요.'));
	return null;
}

/**
 * 메뉴에서 담는다. 저장되지 않은 그림이 든 구간은 단축키로 잘라낼 때도 이 길로 온다. 클립보드에 다 쓴 것을 확인한 뒤에만 지운다.
 * 그사이 덱이 바뀌었으면 담은 것과 달라졌을 수 있어 지우지 않는다.
 * 클립보드에 쓰지 못했으면 그 까닭을 돌려준다. 담을 수 없는 구간이면 편집기의 안내로 알린다.
 */
export async function clipSelection(
	{ view: pressed, actions }: EditorPart, cut: boolean, saving: () => () => void = () => () => undefined
): Promise<Clipped | string | null> {
	const first = pressed.writable || !cut ? clipChosen(pressed, cut, actions.unstored) : null;
	if (typeof first === 'string') actions.notify(first);
	if (!first || typeof first === 'string') return null;
	const late = cut && first.unsaved.length > 0;
	// 기다리는 동안 다시 누른 것은 앞의 것이 마저 한다.
	if (late && waiting?.deck === pressed.deck && waiting.chosen.join() === pressed.chosen.join()) return null;
	const ready = late ? await whenStored({ view: pressed, actions }, saving) : { view: pressed, taken: first };
	if (!ready) return null;
	const { view, taken } = ready;
	copied();
	try {
		await navigator.clipboard.writeText(taken.text);
	} catch {
		if (!late) return cut ? '클립보드에 담지 못해 슬라이드를 삭제하지 않았습니다.' : '클립보드에 담지 못했습니다.';
		(actions.tell ?? actions.notify)('클립보드에 담지 못해 슬라이드를 잘라내지 않았습니다. 그림은 저장했으니 다시 잘라내세요.');
		return null;
	}
	// 클립보드가 곧바로 답하면 명령을 고른 메뉴가 화면에는 아직 열려 있다. 닫힌 것을 그린 뒤에 다른 일을 시작했는지 본다.
	await tick();
	const now = actions.current();
	if (cut && (now.deck !== view.deck || !removeSelection({ view: now, actions }, view.chosen, !untouched(now, view)))) {
		return { message: `슬라이드 ${view.chosen.length}장을 복사했습니다. 그사이 덱이 바뀌어 삭제하지는 않았습니다.`, all: null };
	}
	return taken;
}
