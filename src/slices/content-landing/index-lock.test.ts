/** 다른 Git의 잠금을 기다리는 시간의 셈을 실제로 2초를 쉬지 않고 확인한다. */
import { expect, it, onTestFinished, vi } from 'vitest';
import { lockWait } from './index-lock.server.ts';

it('쉰 시간만 모아 2초에서 멈추고, 그 사이 호출자가 판정에 쓴 시간은 세지 않는다', async () => {
	let now = 0;
	const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
	onTestFinished(() => clock.mockRestore());
	const wait = lockWait();
	/** 한 번 쉬는 사이에 시계가 ms만큼 간다. */
	const rest = (ms: number) => {
		const resting = wait(undefined);
		now += ms;
		return resting;
	};
	expect(await rest(10)).toBe(true);
	now += 60_000;
	expect(await rest(1989)).toBe(true);
	now += 60_000;
	expect(await rest(1)).toBe(true);
	expect(await rest(0)).toBe(false);
});
