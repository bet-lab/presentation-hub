// @vitest-environment jsdom
// 코드가 실리기 전에 누른 단추를 적는 쪽(src/app.html 의 스크립트)과 가져가는 쪽(hub-shell 의 early-press.client.ts)의 계약.
// 실제 화면에서 이어지는지는 tests/e2e/early-press.spec.ts 가 본다.
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { stopEarlyPresses, takeEarlyPress } from '../../src/slices/hub-shell/early-press.client.ts';

const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('src/app.html', 'utf8'))?.[1] ?? '';

beforeEach(() => {
	stopEarlyPresses();
	document.body.innerHTML = '<button data-early="find"><span>찾기</span></button><button data-early="mode">어둡게</button><button id="other">다른 단추</button>';
	new Function(script)();
	return () => vi.useRealTimers();
});

const press = (selector: string) => {
	const at = document.querySelector(selector);
	for (const type of ['pointerdown', 'click']) at?.dispatchEvent(new Event(type, { bubbles: true }));
};

it('마지막으로 누른 단추만 한 번 가져간다', () => {
	press('[data-early="mode"]');
	press('[data-early="find"] span');
	expect(takeEarlyPress('mode')).toBe(false);
	expect(takeEarlyPress('find')).toBe(true);
	expect(takeEarlyPress('find')).toBe(false);
});

it.each([
	['다른 단추를 눌렀으면', () => press('#other')],
	['키를 쳤으면', () => document.body.dispatchEvent(new Event('keydown', { bubbles: true }))],
	['그 단추가 문서에서 사라졌으면', () => document.querySelector('[data-early="find"]')?.remove()],
	['10초가 지났으면', () => vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 10_001)]
])('그 뒤에 %s 버린다', (_, then) => {
	press('[data-early="find"]');
	then();
	expect(takeEarlyPress('find')).toBe(false);
});

it('단추가 모두 듣기 시작한 뒤의 누름은 적지 않는다', () => {
	stopEarlyPresses();
	press('[data-early="find"]');
	expect(takeEarlyPress('find')).toBe(false);
});
