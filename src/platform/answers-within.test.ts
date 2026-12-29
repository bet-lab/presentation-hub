import { expect, it } from 'vitest';
import { answersWithin } from './answers-within.server.ts';

it('기한이 지나면 남은 것을 시작하지 않고, 그때까지 끝난 답은 살린다', async () => {
	const over = new AbortController();
	const started: number[] = [];
	const gates = new Map<number, () => void>();
	const answers = answersWithin([0, 1, 2, 3, 4, 5, 6, 7], 4, async (item) => {
		started.push(item);
		if (item % 2) await new Promise<void>((open) => gates.set(item, open));
		return item * 10;
	}, over.signal);
	await expect.poll(() => gates.size).toBe(4);
	over.abort();
	expect(await answers).toEqual([0, null, 20, null, 40, null, 60, null]);
	expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

	const none: number[] = [];
	expect(await answersWithin([1, 2], 4, async (item) => none.push(item), AbortSignal.abort())).toEqual([null, null]);
	expect(none).toEqual([]);
});

it('기한이 없으면 모두 끝날 때까지 기다린다', async () => {
	expect(await answersWithin([1, 2, 3, 4, 5, 6], 4, async (item) => item > 3)).toEqual([false, false, false, true, true, true]);
	expect(await answersWithin([], 4, async () => true)).toEqual([]);
});
