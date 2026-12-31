import { describe, expect, it } from 'vitest';
import { TYPING_MS } from './slide-number.client.ts';
import { openView } from './view-harness.client.ts';

// 발표자 보기에서 숫자를 누르고 Enter 를 누르면 그 번호의 슬라이드로 간다. 시험 덱은 슬라이드 셋, 정지 자리 여섯(도착은 0, 3, 4)이다.

const status = '.ph-presenter-status';

describe('번호로 가기', () => {
	it('표시 번호의 첫 숫자만 입력해도 다음 숫자를 이어 받으며 진행률은 순번이다', () => {
		const v = openView({}, 11);
		v.state({ at: 0 });
		v.key('Digit1');
		v.key('Enter');
		expect(v.sent).toEqual([]);
		v.key('Digit1');
		v.key('Digit2');
		expect(v.text(status)).toContain('12번 슬라이드로');
		v.key('Enter');
		expect(v.sent).toEqual([['goto', 3]]);
		v.state({ at: 3 });
		expect(v.q('[aria-label="슬라이드 3장 가운데 2번째"]')).toBeTruthy();
	});

	it('숫자를 누르는 동안 갈 곳을 알리고, Enter 를 누르면 그 슬라이드의 도착 화면으로 간다', () => {
		const v = openView();
		v.state({ at: 0 });
		v.key('Digit3');
		expect(v.text(status)).toBe('3번 슬라이드로 가려면 Enter를 누르세요');
		expect(v.sent).toEqual([]);
		v.key('Enter');
		expect(v.sent).toEqual([['goto', 4]]);
		expect(v.text(status)).toBe('');
	});

	it('숫자판의 키도 같고, 없는 번호면 그렇다고 알리고 가지 않는다', () => {
		const v = openView();
		v.state({ at: 0 });
		v.key('Numpad1');
		v.key('Numpad2');
		expect(v.text(status)).toBe('12번 슬라이드는 없습니다. 모두 3장입니다');
		v.key('NumpadEnter');
		expect(v.sent).toEqual([]);
	});

	it.each([['Enter 를 누른 뒤에', true], ['Enter 를 누르지 않고', false]])('없는 번호에 %s 친 숫자는 새 번호다', (_name, enter) => {
		const v = openView();
		v.state({ at: 0 });
		v.key('Digit9');
		if (enter) v.key('Enter');
		expect(v.text(status)).toContain('9번 슬라이드는 없습니다');
		v.key('Digit2');
		v.key('Enter');
		expect(v.sent).toEqual([['goto', 3]]);
	});

	it('쉬면 지워지고, 넘기는 키를 누르면 지우고 넘긴다', () => {
		const v = openView();
		v.state({ at: 0 });
		v.key('Digit2');
		v.pass(TYPING_MS);
		expect(v.text(status)).toBe('');
		v.key('Enter');
		expect(v.sent).toEqual([]);
		v.key('Digit2');
		v.key('PageDown');
		expect(v.text(status)).toBe('');
		v.key('Enter');
		expect(v.sent).toEqual([['next', undefined]]);
	});

	it('단추에 초점이 있어도 누른 숫자 뒤의 Enter 는 번호의 것이다. 목표 시간 칸의 숫자는 그 칸의 것이다', () => {
		const v = openView();
		v.state({ at: 0 });
		v.next.focus();
		v.key('Digit2');
		const enter = new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, cancelable: true });
		v.next.dispatchEvent(enter);
		expect(enter.defaultPrevented).toBe(true);
		expect(v.sent).toEqual([['goto', 3]]);
		v.q('.ph-presenter-goal-field').dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', bubbles: true, cancelable: true }));
		expect(v.text(status)).toBe('');
	});

	it('전체 보기를 편 채로 번호를 고르면 닫고 간다. 서 있는 슬라이드의 도착 화면이면 보내지 않는다', () => {
		const v = openView();
		v.state({ at: 3 });
		v.key('KeyO');
		v.key('Digit1');
		v.key('Enter');
		expect(v.sent).toEqual([['goto', 0]]);
		expect(v.q<HTMLElement>('.ph-overview').hidden).toBe(true);
		v.key('Digit2');
		v.key('Enter');
		expect(v.sent).toHaveLength(1);
	});
});
