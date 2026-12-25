import { describe, expect, it } from 'vitest';
import type { Memory } from './memory.client.ts';
import { openView, closeView } from './view-harness.client.ts';

/** 적은 것을 시험이 들여다보는 기억 */
const memory = (): Memory & { kept: Map<string, string> } => {
	const kept = new Map<string, string>();
	return { kept, get: (name) => kept.get(name) ?? null, set: (name, value) => void (value === null ? kept.delete(name) : kept.set(name, value)) };
};
type View = ReturnType<typeof openView>;
const field = (v: View): HTMLInputElement => v.q<HTMLInputElement>('.ph-presenter-goal-field');
const type = (v: View, text: string): void => {
	field(v).value = text;
	field(v).dispatchEvent(new Event('input', { bubbles: true }));
};
const press = (from: Element, code: string): KeyboardEvent => {
	const event = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });
	from.dispatchEvent(event);
	from.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
	return event;
};

describe('발표자 보기의 시계 자리', () => {
	it('현재 시각을 24시간으로 보이고 시계가 돌 때마다 고친다', () => {
		let at = new Date(2026, 11, 30, 9, 5);
		const v = openView({ wall: () => at });
		expect(v.text('.ph-presenter-wall')).toBe('09:05');
		at = new Date(2026, 11, 30, 14, 30);
		v.pass(250);
		expect(v.text('.ph-presenter-wall')).toBe('14:30');
	});

	it('발표 화면이 아직 재지 않으면 0에 서 있고, 단추는 재기 시작하는 단추다', () => {
		const v = openView();
		v.state({ clockWaiting: true });
		v.pass(90_000);
		expect([v.text('.ph-presenter-clock'), v.text('.ph-presenter-reset')]).toEqual(['00:00', '재기 시작']);
		v.q<HTMLButtonElement>('.ph-presenter-reset').click();
		expect(v.sent).toEqual([['resetClock', undefined]]);
		v.state({ elapsedMs: 0 });
		v.pass(2000);
		expect([v.text('.ph-presenter-clock'), v.text('.ph-presenter-reset')]).toEqual(['00:02', '다시 재기']);
	});

	it('목표 시간을 적으면 남은 시간을 보이고, 넘기면 색과 글로 알린다', () => {
		const v = openView();
		v.state({ elapsedMs: 63_000 });
		expect(v.text('.ph-presenter-left')).toBe('');
		type(v, '20');
		expect(v.text('.ph-presenter-left')).toBe('18:57 남음');
		const timer = v.q<HTMLElement>('.ph-presenter-timer');
		v.state({ elapsedMs: 1_200_000 });
		expect([v.text('.ph-presenter-left'), timer.dataset.over]).toEqual(['00:00 남음', undefined]);
		v.state({ elapsedMs: 1_333_900 });
		expect([v.text('.ph-presenter-left'), timer.dataset.over]).toEqual(['02:13 초과', '']);
		type(v, '30');
		expect([v.text('.ph-presenter-left'), timer.dataset.over]).toEqual(['07:47 남음', undefined]);
		type(v, '');
		expect(v.text('.ph-presenter-left')).toBe('');
	});

	it('목표 시간은 숫자만 받고, 덱마다 기억했다가 다시 열 때 꺼낸다', () => {
		const kept = memory();
		const v = openView({ memory: kept });
		type(v, '2ㅠ5분');
		expect(field(v).value).toBe('25');
		expect([...kept.kept]).toEqual([['goal:/decks/sample/card', '25']]);
		closeView();
		const again = openView({ memory: kept });
		expect(field(again).value).toBe('25');
		again.state();
		expect(again.text('.ph-presenter-left')).toBe('25:00 남음');
		type(again, '0');
		expect(again.text('.ph-presenter-left')).toBe('');
		expect(kept.kept.size).toBe(0);
	});

	it('목표 칸에 초점이 있어도 넘기는 키와 가리는 키는 칸을 떠나 덱의 것이 되고, 숫자와 지우기는 칸의 것이다', () => {
		const v = openView();
		v.state({ at: 1 });
		for (const code of ['Digit2', 'Numpad0', 'Backspace', 'Delete', 'Tab']) {
			field(v).focus();
			expect(press(field(v), code).defaultPrevented, code).toBe(false);
			expect(document.activeElement, code).toBe(field(v));
		}
		expect(v.sent).toEqual([]);
		for (const code of ['PageDown', 'ArrowRight', 'Space', 'ArrowLeft', 'KeyB']) {
			field(v).focus();
			expect(press(field(v), code).defaultPrevented, code).toBe(true);
			expect(document.activeElement, code).toBe(document.body);
		}
		expect(v.sent.map(([action]) => action)).toEqual(['next', 'next', 'next', 'prev', 'coverBlack']);
	});

	it('목표를 다 적고 Enter 나 Escape 를 누르면 칸을 떠난다', () => {
		const v = openView();
		v.state({ at: 1 });
		for (const code of ['Enter', 'NumpadEnter', 'Escape']) {
			field(v).focus();
			press(field(v), code);
			expect(document.activeElement, code).toBe(document.body);
		}
		expect(v.sent).toEqual([]);
	});
});
