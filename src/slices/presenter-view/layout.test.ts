import { describe, expect, it } from 'vitest';
import { closeView, openView } from './view-harness.client.ts';

function press(target: Element, code: string, options: KeyboardEventInit = {}) {
	const event = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...options });
	target.dispatchEvent(event);
	target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
	return event;
}

describe('발표자 보기의 배치', () => {
	it('배치에 초점이 있어도 클리커와 발표 키는 배치를 바꾸지 않고 덱을 조작한다', () => {
		const view = openView();
		view.state({ at: 1 });
		const select = view.q<HTMLSelectElement>('select');
		for (const code of ['PageDown', 'PageUp', 'ArrowRight', 'ArrowLeft', 'KeyB', 'Period', 'KeyW', 'KeyO']) {
			select.focus();
			expect(press(select, code).defaultPrevented, code).toBe(true);
			expect(document.activeElement, code).not.toBe(select);
			expect(select.value).toBe('cue');
		}
		expect(view.sent.map(([action]) => action)).toEqual(['next', 'prev', 'next', 'prev', 'coverBlack', 'coverBlack', 'coverWhite']);
		expect(view.q<HTMLElement>('.ph-overview').hidden).toBe(false);
	});

	it('배치 선택과 브라우저 단축키는 발표 키로 쓰지 않는다', () => {
		const view = openView();
		view.state();
		const select = view.q<HTMLSelectElement>('select');
		select.focus();
		for (const code of ['Space', 'Home', 'End', 'Tab']) expect(press(select, code).defaultPrevented).toBe(false);
		expect(press(select, 'ArrowLeft', { altKey: true }).defaultPrevented).toBe(false);
		expect(press(select, 'KeyB', { ctrlKey: true }).defaultPrevented).toBe(false);
		expect(press(select, 'ArrowDown', { isComposing: true }).defaultPrevented).toBe(false);
		expect(press(select, 'ArrowRight', { metaKey: true }).defaultPrevented).toBe(false);
		press(select, 'ArrowDown');
		expect(select.value).toBe('pair');
		press(select, 'ArrowUp');
		expect(select.value).toBe('cue');
		expect(document.activeElement).toBe(select);
		press(select, 'Escape');
		expect(document.activeElement).not.toBe(select);
		expect(view.sent).toEqual([]);
	});

	it.each(['Enter', 'NumpadEnter'])('분할선에서 숫자 뒤 %s는 번호로 가고, 번호가 없을 때만 초기화한다', (enter) => {
		const view = openView();
		view.state();
		const select = view.q<HTMLSelectElement>('select');
		const work = view.q<HTMLElement>('.ph-presenter-work');
		Object.defineProperties(work, { clientHeight: { value: 800 }, clientWidth: { value: 1200 } });
		select.dispatchEvent(new Event('change'));
		const grip = view.q<HTMLElement>('[role=separator]');
		grip.focus();
		const start = grip.getAttribute('aria-valuenow');
		press(grip, 'ArrowLeft');
		const moved = grip.getAttribute('aria-valuenow');
		expect(moved).not.toBe(start);
		press(grip, 'Digit2');
		press(grip, enter);
		expect(view.sent).toEqual([['goto', 3]]);
		press(grip, enter, { repeat: true });
		expect(grip.getAttribute('aria-valuenow')).toBe(moved);
		press(grip, enter);
		expect(grip.getAttribute('aria-valuenow')).toBe(start);
	});

	it.each(['cue', 'pair', 'focus'])('작은 창에서 %s 분할 비율과 조절 범위가 실제 높이에 맞는다', (layout) => {
		const view = openView();
		const select = view.q<HTMLSelectElement>('select');
		const work = view.q<HTMLElement>('.ph-presenter-work');
		const grip = view.q<HTMLElement>('[role=separator]');
		select.value = layout;
		for (const height of [0, 73, 240, 253, 300, 490]) {
			Object.defineProperty(work, 'clientHeight', { value: height, configurable: true });
			select.dispatchEvent(new Event('change'));
			const min = Number(grip.getAttribute('aria-valuemin'));
			const max = Number(grip.getAttribute('aria-valuemax'));
			expect(min).toBeGreaterThanOrEqual(0);
			expect(max).toBeLessThanOrEqual(100);
			expect(min).toBeLessThanOrEqual(max);
			if (height >= 240) expect(max).toBeGreaterThan(min);
			for (const code of ['Home', 'ArrowDown', 'End', 'ArrowUp', 'Enter']) {
				press(grip, code);
				const now = Number(grip.getAttribute('aria-valuenow'));
				const span = parseFloat(work.style.getPropertyValue('--ph-span'));
				expect(now).toBeGreaterThanOrEqual(min);
				expect(now).toBeLessThanOrEqual(max);
				expect(now).toBe(Math.round(100 * span / Math.max(1, height - 28)));
			}
		}
	});

	it.each(['Home', 'End'])('좌우에서 상하로 바꾼 직후 %s 키를 누르면 새 높이로 분할 비율을 저장한다', (code) => {
		const saved = new Map<string, string | null>();
		const view = openView({ memory: { get: (key) => saved.get(key) ?? null, set: (key, value) => saved.set(key, value) } });
		const select = view.q<HTMLSelectElement>('select');
		const work = view.q<HTMLElement>('.ph-presenter-work');
		const grip = view.q<HTMLElement>('[role=separator]');
		let width = 544;
		// 낮은 창에서 복구 단추가 보이면 분할 방향에 따라 작업 영역의 최소 높이가 달라진다.
		Object.defineProperties(work, {
			clientWidth: { get: () => work.dataset.split === 'vertical' ? width + 16 : width },
			clientHeight: { get: () => work.dataset.split === 'horizontal' ? 240 : 160 }
		});
		const measure = () => select.dispatchEvent(new Event('change'));
		select.value = 'focus';
		measure();
		press(grip, 'Home');
		const vertical = saved.get('split-focus-vertical');
		expect(vertical).toBeDefined();

		width = 456;
		measure();
		press(grip, code);
		const span = () => parseFloat(work.style.getPropertyValue('--ph-span'));
		const first = span();
		const stored = Number(saved.get('split-focus-horizontal'));
		measure();
		const limit = grip.getAttribute(code === 'Home' ? 'aria-valuemin' : 'aria-valuemax');
		expect(String(Math.round(100 * stored))).toBe(limit);
		expect(stored).toBeCloseTo(first / (work.clientHeight - 28), 5);
		expect(span()).toBeCloseTo(first);
		expect(grip.getAttribute('aria-valuenow')).toBe(limit);
		width = 544;
		measure();
		expect(span()).toBeCloseTo((work.clientWidth - 28) * Number(vertical), 5);
		expect(saved.get('split-focus-vertical')).toBe(vertical);
		expect(grip.getAttribute('aria-valuenow')).toBe(grip.getAttribute('aria-valuemin'));
	});

	it('다음 장면의 멈춤점 대사를 먼저 읽고, 구간 안에서 같은 노트를 되풀이하거나 마지막에 남기지 않는다', () => {
		const view = openView();
		const cue = () => view.text('.ph-presenter-cue');
		view.state({ at: 0 });
		expect(cue()).toBe('멈춤점에서만');
		view.state({ at: 1 });
		expect(cue()).toBe('');
		view.state({ at: 2 });
		expect(cue()).toBe('');
		view.state({ at: 3 });
		expect(cue()).toBe('셋째 구간');
		view.state({ at: 5 });
		expect(cue()).toBe('');
	});

	it('모르는 배치를 건너뛰고, 바꾼 배치는 다시 열어도 기억한다', () => {
		const store = new Map([['layout', 'invalid']]);
		const memory = {
			get: (name: string) => store.get(name) ?? null,
			set: (name: string, value: string | null) => {
				if (value === null) store.delete(name);
				else store.set(name, value);
			}
		};
		const view = openView({ memory });
		const select = view.q<HTMLSelectElement>('.ph-presenter-layout');
		expect(select.value).toBe('cue');
		select.value = 'focus';
		select.dispatchEvent(new Event('change'));
		expect(view.q<HTMLElement>('main').dataset.layout).toBe('focus');
		closeView();
		expect(openView({ memory }).q<HTMLSelectElement>('.ph-presenter-layout').value).toBe('focus');
	});
});
