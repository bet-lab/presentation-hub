import type { PresenterDeck } from './boot.model.ts';
import { button, element, slideNumber } from './parts.client.ts';
import type { LoadPicture } from './pictures.client.ts';

/** 세로로 읽던 자리는 그대로 두고 현재 단추 양옆에 이전과 다음이 보이도록 띠만 움직인다. */
export function centerItem(row: HTMLElement, item: HTMLElement | undefined) {
	if (!item || !row.clientWidth) return;
	const limit = row.scrollWidth - row.clientWidth;
	if (limit <= 0) return;
	const rect = item.getBoundingClientRect();
	const left = row.getBoundingClientRect().left + row.clientLeft;
	const center = row.scrollLeft + rect.left + rect.width / 2 - left - row.clientWidth / 2;
	row.scrollLeft = Math.max(0, Math.min(limit, center));
}

/** 그림은 보이는 슬라이드의 도착 화면만 한 번에 하나씩 받는다. 정지 자리 이동은 기존 단추와 같은 명령을 쓴다. */
export function createReel(
	work: HTMLElement, deck: PresenterDeck, stops: readonly HTMLButtonElement[], load: LoadPicture | undefined
) {
	const doc = work.ownerDocument;
	const win = doc.defaultView;
	const reel = element(doc, 'nav', 'desk-reel');
	reel.setAttribute('aria-label', '슬라이드별 이동');
	const beats = element(doc, 'div', 'desk-beats');
	const jump = (at: number, style: string, label: string) => {
		const go = button(doc, style, '');
		go.title = label;
		if (style === 'desk-dot') go.setAttribute('aria-label', label);
		go.dataset.at = String(at);
		go.disabled = true;
		go.addEventListener('click', (event) => {
			if (event.detail > 0) go.blur();
			stops[at]?.click();
		});
		return go;
	};
	const pages = deck.stops.flatMap((stop, at) => {
		if (!load || stop.beat.value !== 0) return [];
		const tile = element(doc, 'div', 'desk-thumb');
		const number = String(slideNumber(stop));
		const title = stop.title?.text ?? '슬라이드 ' + number;
		const go = jump(at, 'desk-jump', number + ' ' + title);
		const cap = element(doc, 'span', 'desk-cap');
		cap.append(element(doc, 'b', '', number), ' ', element(doc, 'span', 'desk-name', title));
		go.append(cap);
		tile.append(go);
		reel.append(tile);
		return [{ tile, go, at, segment: stop.segment.value }];
	});
	if (pages.length) work.append(reel);
	let dots: HTMLButtonElement[] = [];
	let selected: number | undefined;
	let current: number | undefined;
	let enabled = false;
	let active = false;
	let stale = false;
	const done = new Set<number>();
	const visible = new Set<Element>();
	let request: AbortController | null = null;
	const receive = async () => {
		if (!load || request || !active || stale) return;
		const page = pages.find(({ tile, at, segment }) => visible.has(tile) && !done.has(at) && segment === selected)
			?? pages.find(({ tile, at }) => visible.has(tile) && !done.has(at));
		if (!page) return;
		request = new AbortController();
		const { signal } = request;
		const image = await load(page.at, signal).catch(() => 'missing' as const);
		if (signal.aborted) return;
		request = null;
		if (image === 'stale') stale = true;
		else if (image !== 'missing') page.tile.prepend(image);
		if (image !== 'stale') done.add(page.at);
		void receive();
	};
	const visibility = win && 'IntersectionObserver' in win ? new win.IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (entry.isIntersecting) visible.add(entry.target);
			else visible.delete(entry.target);
		}
		void receive();
	}, { root: reel }) : null;

	const center = () => {
		if (active) centerItem(reel, pages.find((page) => page.segment === selected)?.tile);
		centerItem(beats, dots.find((dot) => Number(dot.dataset.at) === current));
	};
	const resize = win && 'ResizeObserver' in win ? new win.ResizeObserver(center) : null;
	if (pages.length) resize?.observe(reel);
	resize?.observe(beats);
	const show = (on: boolean) => {
		if (active === on) return;
		active = on;
		if (!on) {
			visibility?.disconnect();
			visible.clear();
			request?.abort();
			request = null;
			return;
		}
		stale = false;
		center();
		for (const { tile, at } of pages) {
			if (!tile.querySelector('img')) done.delete(at);
			visibility?.observe(tile);
		}
	};
	const marked = () => {
		const markedSegments = new Set<number>();
		stops.forEach((stop, at) => {
			const row = deck.stops[at];
			if (row && stop.hasAttribute('data-marked')) markedSegments.add(row.segment.value);
		});
		for (const page of pages) page.go.toggleAttribute('data-marked', markedSegments.has(page.segment));
		for (const dot of dots) dot.toggleAttribute('data-marked', !!stops[Number(dot.dataset.at)]?.hasAttribute('data-marked'));
	};
	const draw = (at: number | undefined, usable: boolean) => {
		if (current === at && usable === enabled) return;
		current = at;
		enabled = usable;
		const segment = at === undefined ? undefined : deck.stops[at]?.segment.value;
		if (selected !== segment) {
			selected = segment;
			for (const page of pages) {
				if (page.segment === segment) page.go.setAttribute('aria-current', 'page');
				else page.go.removeAttribute('aria-current');
			}
			dots = deck.stops.flatMap((row, index) => row.segment.value === segment
				? [jump(index, 'desk-dot', (row.beat.value + 1) + '번째 장면')] : []);
			beats.replaceChildren(...(dots.length > 1 ? dots : []));
			marked();
		}
		for (const page of pages) page.go.disabled = !usable;
		for (const dot of dots) {
			dot.disabled = !usable;
			if (Number(dot.dataset.at) === at) dot.setAttribute('aria-current', 'step');
			else dot.removeAttribute('aria-current');
		}
		center();
	};
	return {
		beats, available: pages.length > 0, draw, show, marked,
		stop() {
			show(false);
			resize?.disconnect();
		}
	};
}
