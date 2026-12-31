/** 검증기와 문서별 시간 상한을 함께 실행한다. 탭과 파일 입출력을 대역으로 바꿔 가상 시계만으로 진행한다. */
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { createBakeVerifier } from '../../src/slices/capture/index.server.ts';
import { settleInPage } from '../../src/slices/capture/stops.server.ts';

const { launch } = vi.hoisted(() => ({ launch: vi.fn() }));
vi.mock('@playwright/test', () => ({ chromium: { launch }, webkit: {} }));
vi.mock('../../src/slices/capture/bake-archive.server.ts', () => ({ unpackBake: async () => ['index.html'] }));

vi.mock(import('../../src/slices/capture/bake-comparison.server.ts'), async (original) => ({
	...await original(),
	decodeFrame: async (png: Buffer) => ({ png, rgba: Buffer.alloc(4) })
}));

const input = {
	url: 'http://example.invalid/', htmlPath: '/deck.html', zipPath: '/deck.zip', diagnosticsDir: '/diagnostics',
	canvas: { w: 1, h: 1 }, segmentIds: ['one', 'two', 'three']
};

function tab() {
	let url = '';
	const events = new EventEmitter();
	const settle = vi.fn<(stop: number | null) => ReturnType<typeof settleInPage>>().mockResolvedValue(3);
	return {
		on: events.on.bind(events), emit: events.emit.bind(events), settle,
		goto: vi.fn(async (target: string) => { url = target; }),
		url: () => url, isClosed: () => false, emulateMedia: vi.fn(),
		evaluate: async (fn: unknown, stop: number | null) => fn === settleInPage ? settle(stop) : [],
		waitForFunction: async () => ({ jsonValue: () => [], dispose: vi.fn() }),
		screenshot: vi.fn(async () => Buffer.alloc(4))
	};
}

function setup() {
	const hub = tab();
	const inline = tab();
	const folder = tab();
	const tabs = [hub, inline, folder];
	const close = vi.fn();
	launch.mockResolvedValue({
		once: vi.fn(), close: vi.fn(), isConnected: () => true, version: () => '1',
		newContext: async () => ({ newPage: async () => tabs.shift(), close })
	});
	const verifier = createBakeVerifier('chromium');
	const run = () => verifier.compare(input).finally(() => verifier.close());
	return { hub, inline, folder, close, run };
}

/** 브라우저가 끝내지 못했다고 알리는 요청의 대역. errorText 가 없으면 까닭을 모르는 것이다 */
const failedRequest = (type: string, errorText?: string, { method = 'GET', answered = false } = {}) => ({
	method: () => method, resourceType: () => type, failure: () => errorText === undefined ? null : { errorText },
	existingResponse: () => answered ? {} : null
});

afterEach(() => { vi.useRealTimers(); });

it('허브가 한 자리를 찍지 못하면 두 파일의 다시 그리기만 남기고 다음 자리는 다섯 검사를 모두 한다', async () => {
	const { hub, run } = setup();
	hub.screenshot.mockRejectedValueOnce(new Error('촬영 실패'));
	const report = await run();
	expect(report.ok).toBe(false);
	expect(report.failures).toMatchObject([{ format: 'hub', phase: 'capture', stop: 0 }]);
	expect(report.checks.filter((c) => c.stop === 0)).toMatchObject([
		{ format: 'inline', phase: 'repaint' }, { format: 'folder', phase: 'repaint' }
	]);
	expect(report.checks).toHaveLength(12);
});

it('먼저 온 매체 오류와 뒤늦은 매체 오류는 준비에 실패한 이웃에만 적고 다른 요청은 그대로 둔다', async () => {
	const { hub, run } = setup();
	const early = failedRequest('image');
	const late = failedRequest('media');
	const other = failedRequest('script');
	hub.settle.mockImplementation(async (stop) => {
		if (stop === 0) {
			for (const request of [early, late, other]) hub.emit('request', request);
			hub.emit('requestfailed', early);
			hub.emit('requestfailed', other);
			return { message: 'ready-failed: 뒤 구간', segmentId: 'two' };
		}
		if (stop === 1) hub.emit('requestfailed', late);
		return 3;
	});
	const report = await run();
	expect(report.failures.map(({ phase, stop, segmentId }) => [phase, stop, segmentId])).toEqual([
		['request', 1, 'two'], ['request', 0, 'one'], ['ready', 1, 'two'], ['request', 1, 'two']
	]);
	expect(report.checks.filter((c) => c.stop === 1)).toHaveLength(5);
});

it('늦은 요청 오류는 요청을 시작한 자리로 돌리고 응답이 온 자리의 촬영을 막지 않는다', async () => {
	const { hub, run } = setup();
	const request = failedRequest('image');
	hub.settle.mockImplementation(async (stop) => {
		if (stop === 0) hub.emit('request', request);
		if (stop === 1) hub.emit('requestfailed', request);
		return 3;
	});
	const report = await run();
	expect(report.ok).toBe(false);
	expect(report.failures).toMatchObject([{ format: 'hub', phase: 'request', stop: 0, segmentId: 'one' }]);
	expect(report.checks).toHaveLength(15);
});

// Chrome 은 색인이 파일 끝에 있는 영상을 열 때 첫 요청을 스스로 끊는다. 실제로 끊는 것은 tests/e2e/check-scenes.spec.ts 의 tail-clip 이 본다.
// 옛 Chrome 은 크기만 묻는 요청(HEAD)의 답을 받고도 끊겼다고 알린다
it.for([
	{ method: 'GET', type: 'media', why: 'net::ERR_ABORTED', answered: false, ok: true },
	{ method: 'GET', type: 'media', why: 'net::ERR_CONNECTION_RESET', answered: false, ok: false },
	{ method: 'GET', type: 'image', why: 'net::ERR_ABORTED', answered: false, ok: false },
	{ method: 'HEAD', type: 'fetch', why: 'net::ERR_ABORTED', answered: true, ok: true },
	{ method: 'HEAD', type: 'fetch', why: 'net::ERR_ABORTED', answered: false, ok: false }
])('$type 의 $method 요청이 $why 로 끝나면(답을 받았는지 $answered) 통과 여부는 $ok 다', async ({ method, type, why, answered, ok }) => {
	const { hub, run } = setup();
	const request = failedRequest(type, why, { method, answered });
	hub.settle.mockImplementation(async (stop) => {
		if (stop === 0) { hub.emit('request', request); hub.emit('requestfailed', request); }
		return 3;
	});
	const report = await run();
	expect(report.ok).toBe(ok);
	expect(report.failures.map(({ format, phase, message }) => ({ format, phase, message }))).toEqual(
		ok ? [] : [{ format: 'hub', phase: 'request', message: `끊긴 요청(${why}): ${type}` }]
	);
});

it('열지 못한 문서는 자리 번호 없이 중단하고 어느 문서도 이동하지 않는다', async () => {
	const { inline, hub, folder, run } = setup();
	inline.goto.mockRejectedValueOnce(new Error('열기 실패'));
	const report = await run();
	expect(report.ok).toBe(false);
	expect(report.failures).toMatchObject([{ format: 'inline', phase: 'open', stop: null, segmentId: null }]);
	expect(report.checks).toEqual([]);
	for (const page of [hub, folder]) expect(page.settle.mock.calls).toEqual([[null]]);
});

it('한도에서 대기 중인 호출을 남긴 채 다음 자리로 가지 않고 늦은 답도 판정을 바꾸지 않는다', async () => {
	vi.useFakeTimers();
	const { inline, hub, folder, close, run } = setup();
	const arrived = Promise.withResolvers<void>();
	const late = Promise.withResolvers<number>();
	inline.settle.mockImplementation(async (stop) => {
		if (stop !== 1) return 3;
		arrived.resolve();
		return late.promise;
	});
	const work = run();
	await Promise.race([arrived.promise, work]);
	await vi.advanceTimersByTimeAsync(60_000);
	const report = await work;
	expect(report.ok).toBe(false);
	expect(report.failures).toMatchObject([{ format: 'inline', phase: 'ready', stop: 1, segmentId: 'two', message: expect.stringContaining('60초') }]);
	expect(report.checks).toHaveLength(8);
	expect(close).toHaveBeenCalledTimes(3);
	late.resolve(0);
	await vi.advanceTimersByTimeAsync(1);
	for (const page of [hub, inline, folder]) expect(page.settle.mock.calls).toEqual([[null], [0], [1]]);
	expect(report.failures).toHaveLength(1);
});

it('무대가 먼저 준비 시간 초과를 알려도 그 자리에서 중단한다', async () => {
	const { inline, run } = setup();
	inline.settle.mockImplementation(async (stop) => stop === 0 ? { message: 'ready-timeout: 장면 준비' } : 3);
	const report = await run();
	expect(report.ok).toBe(false);
	expect(report.failures).toMatchObject([{ format: 'inline', phase: 'ready', stop: 0 }]);
	expect(report.checks).toHaveLength(3);
	expect(inline.settle.mock.calls).toEqual([[null], [0]]);
});
