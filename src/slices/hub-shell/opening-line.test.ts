/** 이동이 얼마나 이어지면 진행 선이 보이고 걷히는지 본다. 실제 이동은 tests/e2e/hub-shell.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showOpeningLine } from './opening-line-harness.svelte.ts';

const moving = vi.hoisted((): { to(): object | null } => ({ to: () => null }));
vi.mock('$app/state', () => ({ navigating: { get to() { return moving.to(); } } }));

let line: ReturnType<typeof showOpeningLine>;
const go = (to: object | null) => { line.trip.to = to; };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const shown = () => document.querySelector('[data-testid=opening-line]') !== null;
const told = () => document.querySelector('[role=status]')?.textContent;

beforeEach(() => {
	vi.useFakeTimers();
	line = showOpeningLine(moving);
});

afterEach(async () => {
	await line.close();
	vi.useRealTimers();
});

it('0.3초 안에 끝나는 이동에서는 나타나지 않고, 넘게 이어지면 보이고 읽어 주며, 끝나면 걷힌다', async () => {
	go({});
	await pass(290);
	expect([shown(), told()]).toEqual([false, '']);
	go(null);
	await pass(1_000);
	expect([shown(), told()]).toEqual([false, '']);

	go({});
	await pass(310);
	expect([shown(), told()]).toEqual([true, '화면을 여는 중입니다.']);
	go(null);
	await pass(0);
	expect([shown(), told()]).toEqual([false, '']);
});

it('가는 도중 갈 곳이 바뀌어도 처음부터 다시 세지 않고, 보이던 선이 깜박이지 않는다', async () => {
	go({});
	await pass(200);
	go({});
	await pass(110);
	expect(shown()).toBe(true);
	go({});
	await pass(0);
	expect(shown()).toBe(true);
});
