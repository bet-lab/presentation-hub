// 키보드와 단추로 구간과 단계를 오가는 규칙. 어느 줄, 어느 자리로 갈지와 그 줄을 보이는 스크롤을 정한다.
import { tick } from 'svelte';
import type { EditorActions } from './editor.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { PreviewTargetJson } from './preview.wire.ts';

/**
 * 위아래로 움직이는 키가 가리키는 줄의 차례. heights는 보이는 줄의 높이이고 page는 목록 상자에서 한 화면에 보이는 높이다.
 * 한 화면은 두 줄이 상자에 함께 들어가는 가장 먼 줄까지이고, 줄이 상자보다 길어도 한 줄은 간다. 목록을 움직이는 키가 아니면 null이다.
 */
export function rowAfter(key: string, from: number, heights: readonly number[], page: number): number | null {
	const last = heights.length - 1;
	const within = (index: number) => Math.min(last, Math.max(0, index));
	if (key === 'ArrowUp') return within(from - 1);
	if (key === 'ArrowDown') return within(from + 1);
	if (key === 'Home') return 0;
	if (key === 'End') return last;
	const step = key === 'PageUp' ? -1 : key === 'PageDown' ? 1 : 0;
	if (!step) return null;
	let [at, room] = [from, page - (heights[from] ?? 0)];
	for (let next = from + step; heights[next] !== undefined; next += step) {
		room -= heights[next] ?? 0;
		if (room < 0) break;
		at = next;
	}
	return at === from ? within(from + step) : at;
}

/**
 * 구간의 줄 전체를 목록 상자 안에서 보이게 한다. 상자만 스크롤하므로 좁은 화면에서도 무대가 밀려나지 않는다.
 * 줄이 걸쳐 있으면 가까운 쪽으로 맞추고, 아예 벗어나 있으면 앞뒤 구간도 보이게 가운데에 둔다.
 */
export function showRow(list: HTMLElement, line: Element) {
	const [row, box] = [line.getBoundingClientRect(), list.getBoundingClientRect()];
	const [above, below] = [row.top - box.top, row.bottom - box.bottom];
	// 상자보다 긴 줄은 머리부터 보인다.
	if (row.bottom <= box.top || row.top >= box.bottom) list.scrollTop += Math.min(above, (above + below) / 2);
	else if ((above < 0) !== (below > 0)) list.scrollTop += Math.abs(above) < Math.abs(below) ? above : below;
}

type Span = Pick<DOMRect, 'top' | 'bottom'>;

/** 편집기가 한 줄로 쌓여 무대와 목록이 위아래로 떨어져 있고, 무대가 화면에 다 보이지 않는다. */
export const stageAway = (stage: Span, list: Span, height: number) =>
	(stage.bottom <= list.top || list.bottom <= stage.top) && (stage.top < 0 || stage.bottom > height);

/**
 * 목록에서 누른 것이 보이게 화면을 무대로 옮긴다. 쌓인 편집기에서는 무대가 맨 위에 있어 편집기의 머리로 간다.
 * 이미 보이거나 목록과 나란히 있으면 그대로 두고 false를 준다. 옮겼으면 초점은 화면을 움직이지 않고 그 구간의 제목에 둔다.
 * WebKit은 누른 단추에 초점을 두지 않고 전환의 단추는 고르면 바뀔 수 있어, 초점을 되찾느라 화면을 그 줄로 되돌리기 때문이다.
 */
export function showStage(list: Element, id: string) {
	const editor = list.closest('[data-deck-editor]');
	const stage = editor?.querySelector('[data-editor-stage]');
	if (!editor || !stage || !stageAway(stage.getBoundingClientRect(), list.getBoundingClientRect(), innerHeight)) return false;
	// 구간마다 버전과 속성의 높이가 다르다. 새 배치를 그린 뒤 한 번에 돌아간다.
	void tick().then(() => {
		if (!editor.isConnected) return;
		list.querySelector<HTMLElement>(`[data-segment-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
		editor.scrollIntoView({ block: 'start', behavior: 'instant' });
	});
	return true;
}

/**
 * 다음에 화면을 만질 때까지 목록을 보던 자리에 둔다. 쌓인 편집기에서는 목록 위에 편집 칸이 있어, 지금 구간이 바뀌어
 * 칸의 길이가 달라지거나 잠깐 비면 목록이 화면 밖으로 밀려난다. 돌려주는 함수를 부르면 그만둔다.
 */
export function holdPlace(list: Element): () => void {
	const editor = list.closest('[data-deck-editor]');
	const top = list.getBoundingClientRect().top;
	const back = () => scrollBy({ top: list.getBoundingClientRect().top - top, behavior: 'instant' });
	const sizes = new ResizeObserver(back);
	if (editor) sizes.observe(editor);
	const held = new AbortController();
	const release = () => { held.abort(); sizes.disconnect(); };
	for (const type of ['pointerdown', 'wheel', 'keydown']) addEventListener(type, release, { capture: true, passive: true, signal: held.signal });
	void tick().then(() => { if (!held.signal.aborted) back(); });
	return release;
}

/**
 * 좌우로 움직일 때 이 구간에서 갈 자리. 들어오는 전환(있을 때만), 도착, 멈춤점의 차례로 한 자리씩 가고 끝이면 null이다.
 * 다른 구간을 보고 있었으면 이 구간의 도착이다. 두 멈춤점 사이를 훑고 있었으면 그 앞이나 뒤의 자리다.
 */
export function placeAfter(
	{ id, beats, range }: SegmentJson, target: PreviewTargetJson | null, step: 1 | -1, entering: boolean
): PreviewTargetJson | null {
	if (target?.segment !== id) return { segment: id, beat: 0 };
	if ('t' in target) return step > 0 ? { segment: id, beat: 0 } : null;
	const points = [range?.[0] ?? 0, ...beats.map(({ at }) => at)];
	const beat = 'beat' in target ? target.beat + step
		: step > 0 ? points.findIndex((at) => at > target.progress) : points.findLastIndex((at) => at < target.progress);
	if (points[beat] !== undefined) return { segment: id, beat };
	return beat < 0 && step < 0 && entering ? { segment: id, t: 0.5 } : null;
}

type Standing = { view: { deck: Pick<DeckJson, 'segments'>; segment: SegmentJson | null }; actions: Pick<EditorActions, 'choose'> };

/** 덱의 차례로 앞이나 다음 구간의 도착으로 간다. 초점은 그대로 둔다. 더 없으면 하지 않는다. */
export function stepSegment({ view, actions }: Standing, step: 1 | -1) {
	const { segments } = view.deck;
	const from = segments.findIndex(({ id }) => id === view.segment?.id);
	const next = from < 0 ? undefined : segments[from + step];
	if (next) actions.choose([next.id], { segment: next.id, beat: 0 });
	return !!next;
}
