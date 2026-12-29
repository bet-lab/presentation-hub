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

it('실험 관리에서 409 경고를 합치기로만 받고 확인할 때 원래 태그와 확인값을 함께 보낸다', async () => {
	const url = '/api/experiments';
	const tag = '"tag"';
	const command = { action: 'land', name: 'study' } as const;
	const warning = { state: 'warning', message: '덱 book · 2번 · sample-card', token: 'b'.repeat(64) };
	const request = vi.fn<typeof fetch>()
		.mockResolvedValueOnce(Response.json(warning, { status: 409 }))
		.mockResolvedValueOnce(Response.json({ state: 'landed', commit: 'a'.repeat(40) }))
		.mockResolvedValueOnce(Response.json(warning))
		.mockResolvedValueOnce(Response.json(warning, { status: 409 }));
	vi.stubGlobal('fetch', request);
	expect(await changeExperiment(url, command, tag)).toEqual({ result: warning });
	expect(request).toHaveBeenCalledOnce();
	const checked = { ...command, confirmMissing: warning.token };
	expect(await changeExperiment(url, checked, tag)).toMatchObject({ result: { state: 'landed' } });
	expect(request.mock.calls[1]?.[1]).toMatchObject({ headers: { 'if-match': tag }, body: JSON.stringify(checked) });
	expect(await changeExperiment(url, command, tag)).toHaveProperty('error');
	expect(await changeExperiment(url, { action: 'catchup', name: 'study' }, tag)).toHaveProperty('error');
});
