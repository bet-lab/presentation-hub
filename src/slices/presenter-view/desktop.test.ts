import { afterEach, expect, it, vi } from 'vitest';
import { reviewAppearance } from './appearance.client.ts';
import { closeView, openView } from './view-harness.client.ts';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function select(control: HTMLSelectElement, value: string) {
	control.value = value;
	control.dispatchEvent(new Event('change', { bubbles: true }));
}

it('청중 화면의 응답을 기다리고 가림, 빈 화면, 판 차이와 끊김을 구별한다', () => {
	const view = openView();
	const badge = view.q<HTMLElement>('.desk-audience');
	const text = () => [badge.dataset.state, badge.textContent];
	expect(text()).toEqual(['waiting', '청중 화면 연결 대기']);
	view.state();
	view.key('KeyB');
	expect(text()).toEqual(['live', '청중 화면 표시 중']);
	view.state({ cover: 'black' });
	expect(text()).toEqual(['covered', '청중 화면 검게 가림']);
	view.state({ cover: 'white' });
	expect(text()).toEqual(['covered', '청중 화면 희게 가림']);
	view.state({ cover: 'black', connected: false });
	expect(text()).toEqual(['error', '청중 화면 연결 끊김']);
	view.state({ total: 3 });
	expect(text()).toEqual(['error', '청중 화면 확인 필요']);
	const unseen = { at: 2, failed: false, blank: true, next: 2 };
	view.state({ unseen });
	expect(text()).toEqual(['waiting', '청중 화면 불러오는 중']);
	view.state({ unseen: { ...unseen, failed: true } });
	view.key('Digit1');
	expect(text()).toEqual(['error', '청중 화면 확인 필요']);
});

it('검토 창과 발표자 창의 밝기가 양쪽에서 바뀌고, 기기 설정과 저장값을 따른다', () => {
	const device = Object.assign(new EventTarget(), { matches: false });
	vi.stubGlobal('matchMedia', () => device);
	const saved = new Map<string, string | null>();
	const memory = { get: (key: string) => saved.get(key) ?? null, set: (key: string, value: string | null) => saved.set(key, value) };
	const view = openView({ memory });
	const mode = view.q<HTMLSelectElement>('#desk-mode');
	const label = reviewAppearance(document);
	if (!label) throw new Error('검토 창 밝기가 없다');
	view.root.append(label);
	const review = view.q<HTMLSelectElement>('#review-mode');
	const theme = () => document.documentElement.dataset.desk;
	expect(theme()).toBe('light');
	select(mode, 'dark');
	expect([theme(), review.value]).toEqual(['dark', 'dark']);
	select(review, 'system');
	expect([theme(), mode.value]).toEqual(['light', 'system']);
	device.matches = true;
	device.dispatchEvent(new Event('change'));
	expect([theme(), mode.value]).toEqual(['dark', 'system']);
	closeView();
	device.dispatchEvent(new Event('change'));
	expect(theme()).toBeUndefined();
	expect(reviewAppearance(document)).toBeNull();
	const again = openView({ memory });
	expect(again.q<HTMLSelectElement>('#desk-mode').value).toBe('system');
	expect(theme()).toBe('dark');
});

function desktop() {
	const size = Object.assign(new EventTarget(), { matches: true });
	const dark = Object.assign(new EventTarget(), { matches: false });
	vi.stubGlobal('matchMedia', (query: string) => query.includes('width') ? size : dark);
	vi.stubGlobal('ResizeObserver', function resizeObserver() {
		return { observe() {}, disconnect() {} };
	});
	vi.stubGlobal('IntersectionObserver', function intersectionObserver(notify: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
		return {
			observe(target: Element) { notify([{ target, isIntersecting: true }]); },
			disconnect() {}
		};
	});
	vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
	vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(720);
	return (wide: boolean) => {
		size.matches = wide;
		size.dispatchEvent(new Event('change'));
	};
}

it('도착 화면만 받아 현재 슬라이드와 멈춤점을 따로 표시하고 끊기면 둘 다 끈다', async () => {
	const resize = desktop();
	const load = vi.fn(async () => document.createElement('img'));
	const view = openView({ loadPicture: load });
	view.state({ at: 1 });
	await vi.waitFor(() => expect(view.root.querySelectorAll('.desk-thumb img')).toHaveLength(3));
	expect(load).toHaveBeenCalledTimes(3);
	expect(view.root.querySelectorAll('.desk-thumb iframe')).toHaveLength(0);
	expect(view.q<HTMLElement>('.desk-jump[aria-current]').dataset.at).toBe('0');
	expect(view.q<HTMLElement>('.desk-dot[aria-current]').dataset.at).toBe('1');
	const dot = view.q<HTMLButtonElement>('.desk-dot[data-at="2"]');
	const slide = view.q<HTMLButtonElement>('.desk-jump[data-at="3"]');
	expect(slide.getAttribute('aria-label')).toBeNull();
	expect(slide.textContent).toBe('2 슬라이드 2');
	expect(dot.getAttribute('aria-label')).toBe('3번째 장면');
	dot.click();
	slide.click();
	expect(view.sent).toEqual([['goto', 2], ['goto', 3]]);
	view.state({ at: 1, connected: false });
	expect([dot.disabled, slide.disabled]).toEqual([true, true]);
	view.state({ at: 3 });
	expect(view.root.querySelectorAll('.desk-dot')).toHaveLength(0);
	expect(slide.getAttribute('aria-current')).toBe('page');
	resize(false);
	expect(view.root.querySelectorAll('.ph-presenter-steps .ph-presenter-step')).toHaveLength(4);
	resize(true);
	expect(view.q('.desk-transport .ph-presenter-step').textContent).toBe('이전');
});

it('대본을 넓혀도 전체 보기가 Esc를 먼저 받고, 배치와 창 크기를 바꾸면 원래로 돌아간다', () => {
	const resize = desktop();
	const view = openView();
	view.state();
	const main = view.q('main');
	const focus = view.q<HTMLButtonElement>('.desk-focus');
	const layout = view.q<HTMLSelectElement>('.ph-presenter-layout');
	expect(main.hasAttribute('data-reel')).toBe(false);
	focus.click();
	expect(document.activeElement).toBe(view.q('.ph-presenter-notes-body'));
	view.key('KeyO');
	view.key('Escape');
	expect(main.hasAttribute('data-script')).toBe(true);
	view.key('Escape');
	expect(main.hasAttribute('data-script')).toBe(false);
	expect(document.activeElement).toBe(focus);
	focus.click();
	select(layout, 'pair');
	expect(main.hasAttribute('data-script')).toBe(false);
	select(layout, 'cue');
	focus.click();
	resize(false);
	expect(main.hasAttribute('data-script')).toBe(false);
	expect(main.hasAttribute('data-wide')).toBe(false);
	closeView();
	resize(true);
	expect(main.hasAttribute('data-wide')).toBe(false);
});

it('썸네일을 한 번에 하나만 청하며 대본을 넓히거나 창을 닫으면 진행 중인 요청을 거둔다', () => {
	desktop();
	const pending: AbortSignal[] = [];
	const view = openView({ loadPicture: async (_at, signal) => {
		pending.push(signal);
		await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
		return 'missing';
	} });
	view.state();
	expect(pending).toHaveLength(1);
	const focus = view.q<HTMLButtonElement>('.desk-focus');
	focus.click();
	expect(pending[0]?.aborted).toBe(true);
	focus.click();
	expect(pending).toHaveLength(2);
	closeView();
	expect(pending[1]?.aborted).toBe(true);
});

it('작은 창의 번호 띠는 현재 자리를 가운데 두되 처음과 마지막에서 멈춘다', () => {
	const view = openView();
	const row = view.q<HTMLElement>('.ph-presenter-strip');
	Object.defineProperties(row, { clientWidth: { value: 100 }, scrollWidth: { value: 240 } });
	vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 100, 100, 30));
	view.stops().forEach((item, at) => {
		vi.spyOn(item, 'getBoundingClientRect').mockImplementation(() => new DOMRect(8 + at * 40 - row.scrollLeft, 100, 40, 30));
	});
	view.state({ at: 2 });
	expect(row.scrollLeft).toBe(50);
	view.state({ at: 5 });
	expect(row.scrollLeft).toBe(140);
	view.state({ at: 0 });
	expect(row.scrollLeft).toBe(0);
});
