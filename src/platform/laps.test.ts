import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addLap, lap, lapNote, withLaps } from './laps.server.ts';

beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
afterEach(() => { vi.useRealTimers(); });

const work = (ms: number) => async () => { vi.advanceTimersByTime(ms); };

it('이름이 같은 단계는 더하고, 있었던 일은 시간 없이 처음 나온 차례로 적는다', async () => {
	const report = vi.fn();
	const answer = await withLaps(async () => {
		await lap('compare', work(30));
		lapNote('rebuilt: files');
		await lap('publish', work(20));
		await lap('compare', work(5));
		addLap('media', 7.4);
		return '답';
	}, report);
	expect(answer).toBe('답');
	expect(report.mock.calls).toEqual([[55, 'compare 35, rebuilt: files, publish 20, media 7']]);
});

it('실패한 일도 거기까지의 단계를 넘기고 오류를 그대로 던진다', async () => {
	const report = vi.fn();
	const cause = new Error('실패');
	await expect(withLaps(() => lap('check', async () => {
		vi.advanceTimersByTime(12);
		throw cause;
	}), report)).rejects.toBe(cause);
	expect(report.mock.calls).toEqual([[12, 'check 12']]);
});

it('함께 도는 두 일의 단계를 섞지 않고, 재는 쪽이 없으면 일만 한다', async () => {
	const steps: string[] = [];
	await Promise.all(['a', 'b'].map((name) => withLaps(async () => {
		await Promise.resolve();
		lapNote(name);
	}, (_, found) => steps.push(found))));
	expect(steps.toSorted()).toEqual(['a', 'b']);
	expect(await lap('compare', async () => '답')).toBe('답');
	expect(() => lapNote('rebuilt: files')).not.toThrow();
});
