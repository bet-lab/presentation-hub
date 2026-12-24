import { afterEach, expect, it, vi } from 'vitest';
import { changeExperiment } from './experiment.client.ts';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it('실험을 바꾸는 요청은 30분까지 기다리고, 지나면 되풀이하지 않고 상태를 확인하라고 알린다', async () => {
	const deadline = new AbortController();
	const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
	const request = vi.fn<typeof fetch>((_url, options) => new Promise((_resolve, reject) => {
		options?.signal?.addEventListener('abort', () => reject(options.signal?.reason));
	}));
	vi.stubGlobal('fetch', request);
	const result = changeExperiment('/api/experiments', { action: 'land', name: 'study' }, '"tag"');
	expect(timeout).toHaveBeenCalledWith(1_800_000);
	deadline.abort();
	expect(await result).toEqual({ error: expect.stringContaining('다시 실행하기 전에 실험 상태') });
	expect(request).toHaveBeenCalledOnce();
});
