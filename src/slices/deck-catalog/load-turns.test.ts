import { describe, expect, it } from 'vitest';
import { createLoadTurns } from './load-turns.client.ts';

describe('덱 목록 받기의 차례', () => {
	it('받기가 하나면 끝날 때까지 지금 것이다', () => {
		const turns = createLoadTurns();
		const only = turns.start();
		expect(only()).toBe(true);
		expect(only()).toBe(true);
	});

	it('받기가 겹치면 마지막에 시작한 것만 지금 것이고, 먼저 시작한 것이 늦게 끝나도 덮지 않는다', () => {
		const turns = createLoadTurns();
		const first = turns.start();
		const second = turns.start();
		// 나중에 시작한 것이 먼저 끝난다
		expect(second()).toBe(true);
		// 먼저 시작한 것이 늦게 끝나도 지금 것이 아니다
		expect(first()).toBe(false);
		expect(second()).toBe(true);
	});

	it('앞 요청과 화면을 떠날 때의 요청을 취소하고, 떠난 뒤에는 시작하지 않는다', () => {
		const turns = createLoadTurns();
		const first = new AbortController();
		const second = new AbortController();
		const late = new AbortController();
		turns.start(first);
		turns.start(second);
		expect(first.signal.aborted).toBe(true);
		expect(second.signal.aborted).toBe(false);
		turns.stop();
		expect(second.signal.aborted).toBe(true);
		turns.start(late);
		expect(late.signal.aborted).toBe(true);
	});

	it('멈춘 뒤에는 진행 중이던 어느 받기도 지금 것이 아니다', () => {
		const turns = createLoadTurns();
		const first = turns.start();
		const second = turns.start();
		turns.stop();
		expect(first()).toBe(false);
		expect(second()).toBe(false);
	});

	it('멈춘 뒤에 시작한 받기도 지금 것이 아니다', () => {
		const turns = createLoadTurns();
		turns.stop();
		const late = turns.start();
		expect(late()).toBe(false);
	});
});
