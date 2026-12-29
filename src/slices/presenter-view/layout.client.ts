import type { StopNotes } from './boot.model.ts';
import type { Memory } from './memory.client.ts';
import { element } from './parts.client.ts';
import type { SlideNumber } from './slide-number.client.ts';

// 같은 구간에서 공통 노트를 다시 읽어 주지 않는다. 줄바꿈도 대사의 경계로 본다.
export function nextCue(current?: StopNotes, next?: StopNotes): string {
	const beat = next?.beatNotes?.text.trim();
	const common = next?.notes?.text.trim();
	const text = beat || (common === current?.notes?.text.trim() ? '' : common);
	if (!text) return '';
	const line = text.split('\n', 1)[0] ?? '';
	return new Intl.Segmenter('ko', { granularity: 'sentence' }).segment(line).containing(0)?.segment.trim() ?? '';
}

const layouts = new Map([['cue', '다음 대사'], ['pair', '나란히'], ['focus', '현재 중심']]);
const dividerSize = 28;
const selectionKeys = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'Space', 'Escape', 'Enter', 'NumpadEnter']);

export function layoutControls(doc: Document) {
	const label = element(doc, 'label', 'ph-presenter-layout-label');
	const select = element(doc, 'select', 'ph-presenter-layout');
	select.setAttribute('aria-label', '화면 배치');
	for (const [value, name] of layouts) {
		const option = element(doc, 'option', '', name);
		option.value = value;
		select.append(option);
	}
	label.append(element(doc, 'span', '', '배치'), select);
	const work = element(doc, 'div', 'ph-presenter-work');
	const divider = element(doc, 'div', 'ph-presenter-divider');
	divider.tabIndex = 0;
	divider.setAttribute('role', 'separator');
	divider.setAttribute('aria-label', '슬라이드와 노트 크기 조절');
	divider.setAttribute('aria-controls', 'ph-presenter-now');
	divider.title = '끌거나 방향키로 조절 · 두 번 클릭하거나 Enter로 초기화';
	divider.setAttribute('aria-description', divider.title);
	return { label, select, work, divider };
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** 바깥 칸이 달라질 때만 다시 잰다. 분할선이 움직여도 두 카드 문서와 읽던 노트를 옮기거나 새로 만들지 않는다. */
export function mountLayout(
	main: HTMLElement, controls: ReturnType<typeof layoutControls>, ratio: number, memory: Memory, number: Pick<SlideNumber, 'handles'>
) {
	const { select, work, divider } = controls;
	const win = main.ownerDocument.defaultView;
	const params = new URLSearchParams(win?.location.search);
	const specified = params.get('layout') ?? '';
	const saved = memory.get('layout') ?? '';
	select.value = layouts.has(specified) ? specified : layouts.has(saved) ? saved : 'cue';
	work.style.setProperty('--ph-grip', `${dividerSize}px`);

	let vertical = false;
	let size = 0;
	let min = 0;
	let max = 0;
	let span = 0;
	let key = '';
	let automatic = 0;
	let drag: { id: number; start: number; span: number } | null = null;
	const choices = new Map<string, number | null>();

	const draw = (px: number): void => {
		span = clamp(px, min, max);
		work.style.setProperty('--ph-span', `${span}px`);
		const percent = (value: number): string => String(Math.round(100 * value / size));
		divider.setAttribute('aria-valuemin', percent(min));
		divider.setAttribute('aria-valuemax', percent(max));
		divider.setAttribute('aria-valuenow', percent(span));
		divider.setAttribute('aria-valuetext', `슬라이드 ${percent(span)}%`);
	};
	const save = (reset = false): void => {
		const value = reset ? null : span / size;
		choices.set(key, value);
		memory.set(key, value === null ? null : String(value));
		if (reset) draw(automatic);
	};

	const finish = (): void => {
		if (!drag) return;
		if (drag.span !== span) save();
		delete work.dataset.resizing;
		drag = null;
	};
	const measure = (): void => {
		finish();
		const layout = select.value;
		if (main.dataset.layout !== layout) main.dataset.layout = layout;
		let { clientWidth: width, clientHeight: height } = work;
		vertical = layout !== 'pair' && width >= 540 && width > height;
		const axis = vertical ? 'vertical' : 'horizontal';
		if (work.dataset.split !== axis) {
			work.dataset.split = axis;
			divider.setAttribute('aria-orientation', axis);
			// 방향을 바꾸면 작업 영역의 최소 높이도 달라진다. 첫 키 입력부터 새 크기로 조절한다.
			({ clientWidth: width, clientHeight: height } = work);
		}
		size = Math.max(1, (vertical ? width : height) - dividerSize);
		// 작은 화면과 그 위쪽 간격. 세로로 쌓을 때도 노트를 읽을 자리를 남긴다.
		const preview = vertical ? clamp(height * 0.22, 64, 190) : clamp(height * 0.22, 48, 104);
		work.style.setProperty('--ph-preview', `${preview}px`);
		if (vertical) {
			min = Math.min(320, size * 0.44);
			max = size - Math.min(300, size * 0.5);
			const available = height - 30 - (layout === 'cue' ? preview + 16 : 0);
			automatic = Math.min(size * (layout === 'cue' ? 2 / 3 : 0.72), available * ratio);
		} else {
			// 다음 화면은 배치에 따라 분할선 위나 아래에 고정된다. 남은 높이에서 지금 화면과 노트의 최솟값을 함께 줄인다.
			const fixed = layout === 'pair' ? 0 : Math.min(size, preview + 12);
			const extra = layout === 'cue' ? fixed : 0;
			const room = size - fixed;
			min = extra + Math.min(82, room * 0.42);
			max = extra + room - Math.min(clamp(size * 0.33, 100, 160), room * 0.47);
			const available = layout === 'pair' ? (width - 16) / 2 : width;
			automatic = Math.min(size * 0.66, available / ratio + 30 + extra);
		}
		key = `split-${layout}-${axis}`;
		if (!choices.has(key)) {
			const stored = Number(memory.get(key));
			choices.set(key, stored > 0 && stored < 1 ? stored : null);
		}
		const choice = choices.get(key);
		draw(choice ? choice * size : automatic);
	};
	const position = (event: PointerEvent): number => vertical ? event.clientX : event.clientY;
	divider.addEventListener('pointerdown', (event) => {
		if (drag || event.button !== 0 || !event.isPrimary) return;
		event.preventDefault();
		divider.blur();
		select.blur();
		divider.setPointerCapture(event.pointerId);
		drag = { id: event.pointerId, start: position(event), span };
		work.dataset.resizing = '';
	});
	divider.addEventListener('pointermove', (event) => {
		if (event.pointerId === drag?.id) draw(drag.span + position(event) - drag.start);
	});
	divider.addEventListener('lostpointercapture', (event) => {
		if (event.pointerId === drag?.id) finish();
	});
	divider.addEventListener('dblclick', () => save(true));
	divider.addEventListener('keydown', (event) => {
		if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || number.handles(event.code)) return;
		const code = event.code;
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', 'NumpadEnter', 'Space', 'Escape'].includes(code)) return;
		event.preventDefault();
		event.stopPropagation();
		if (code === 'Escape') return divider.blur();
		if (code === 'Enter' || code === 'NumpadEnter') {
			if (!event.repeat) save(true);
			return;
		}
		if (code === 'Home') draw(min);
		else if (code === 'End') draw(max);
		else if (code === (vertical ? 'ArrowRight' : 'ArrowDown')) draw(span + 16);
		else if (code === (vertical ? 'ArrowLeft' : 'ArrowUp')) draw(span - 16);
		else return;
		save();
	});
	let picking = false;
	select.addEventListener('pointerdown', () => { picking = true; });
	select.addEventListener('keydown', (event) => {
		picking = false;
		if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || number.handles(event.code)) return;
		if (!selectionKeys.has(event.code)) return;
		event.stopPropagation();
		if (event.code === 'Escape' || event.code === 'Enter' || event.code === 'NumpadEnter') {
			event.preventDefault();
			select.blur();
		}
		// macOS는 방향키가 목록을 펼치기만 한다. 연달아 눌러도 배치를 바로 바꾸고, 스페이스로 목록을 연다.
		if (event.code === 'ArrowDown' || event.code === 'ArrowUp') {
			event.preventDefault();
			select.selectedIndex = clamp(select.selectedIndex + (event.code === 'ArrowDown' ? 1 : -1), 0, select.length - 1);
			select.dispatchEvent(new Event('change'));
		}
	});
	select.addEventListener('change', () => {
		memory.set('layout', select.value);
		if (win && params.has('layout')) {
			const address = new URL(win.location.href);
			address.searchParams.set('layout', select.value);
			win.history.replaceState(win.history.state, '', address);
		}
		measure();
		if (picking) select.blur();
	});
	measure();
	const watch = win && 'ResizeObserver' in win ? new win.ResizeObserver(measure) : null;
	watch?.observe(work);
	win?.addEventListener('blur', finish);
	return () => {
		watch?.disconnect();
		win?.removeEventListener('blur', finish);
	};
}
