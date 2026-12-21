import { afterEach, describe, expect, it, vi } from 'vitest';
import { withCaptureBrowser } from '../../src/platform/capture-browser.server.ts';
import { takeStops } from '../../src/slices/capture/stops.server.ts';

// 실제 플레이어·PDF의 검증은 브라우저 시험이 맡는다. 여기서는 Playwright가 답하지 않거나
// 촬영 중에 던지는 경우에도 처음 실패한 자리와 앞서 모은 요청 오류를 보존하는지 본다.
const page = vi.hoisted(() => ({
	emulateMedia: vi.fn(),
	goto: vi.fn(),
	on: vi.fn(),
	evaluate: vi.fn(),
	waitForFunction: vi.fn()
}));
vi.mock('playwright', () => ({
	webkit: {},
	chromium: {
		launch: async () => ({
			once: vi.fn(),
			newContext: async () => ({ newPage: async () => page, close: vi.fn() }),
			close: vi.fn()
		})
	}
}));

afterEach(() => {
	vi.useRealTimers();
	vi.resetAllMocks();
});

describe('공통 촬영의 실패 자리', () => {
	const run = (shoot: (at: number) => Promise<number>, path: { stops: number; indices: number[] } | null = null) =>
		withCaptureBrowser('chromium', (withPage) =>
			withPage({ w: 1280, h: 720 }, async (tab) => {
				vi.useFakeTimers();
				const result = takeStops(tab, 'http://example.invalid/', path, shoot);
				await vi.advanceTimersByTimeAsync(70_000);
				return result;
			})
		);

	it('문서를 열지 못하면 첫 자리의 준비 실패와 달리 자리 번호가 없다', async () => {
		page.goto.mockRejectedValue(new Error('연결 실패'));
		const shoot = vi.fn(async (at: number) => at);
		expect(await run(shoot)).toEqual({ ok: false, stop: null, message: '연결 실패' });
		expect(page.evaluate).not.toHaveBeenCalled();
		expect(shoot).not.toHaveBeenCalled();
	});

	it.each([null, 0, 1])('창구가 응답하지 않는 자리 %s에서 60초 한도로 끝낸다', async (stuck) => {
		page.evaluate.mockImplementation(async (_, index) => index === stuck ? new Promise(() => {}) : 3);
		page.waitForFunction.mockResolvedValue({ jsonValue: () => [], dispose: vi.fn() });
		const shoot = vi.fn(async (at: number) => at);
		expect(await run(shoot)).toEqual({ ok: false, stop: stuck ?? 0, message: expect.stringContaining('60초') });
		expect(shoot).toHaveBeenCalledTimes(stuck ?? 0);
	});

	it('첫 자리에서 준비와 촬영이 합쳐서 60초를 넘으면 한도에서 멈춘다', async () => {
		page.evaluate.mockImplementation(async (_, index) => {
			if (index === null) await new Promise((resolve) => setTimeout(resolve, 10_000));
			return 1;
		});
		page.waitForFunction.mockResolvedValue({ jsonValue: () => [], dispose: vi.fn() });
		const result = await run(async () => {
			await new Promise((resolve) => setTimeout(resolve, 55_000));
			return 1;
		});
		expect(result).toEqual({ ok: false, stop: 0, message: expect.stringContaining('60초') });
	});

	it('첫 자리의 매체가 깨졌으면 건너뛰기 전에 그 자리에서 멈춘다', async () => {
		page.evaluate.mockResolvedValue(3);
		page.waitForFunction.mockResolvedValue({ jsonValue: () => ['깨진 그림'], dispose: vi.fn() });
		const shoot = vi.fn(async (at: number) => at);
		expect(await run(shoot, { stops: 3, indices: [2, 0] })).toEqual({ ok: false, stop: 0, message: '깨진 그림' });
		expect(shoot).not.toHaveBeenCalled();
		expect(page.evaluate).toHaveBeenCalledTimes(1);
	});

	it('첫 자리에서 그림을 기다리다 한도를 넘기면 촬영하지 않는다', async () => {
		page.evaluate.mockResolvedValue(3);
		page.waitForFunction.mockRejectedValue(Object.assign(new Error('시간 초과'), { name: 'TimeoutError' }));
		const shoot = vi.fn(async (at: number) => at);
		expect(await run(shoot)).toEqual({ ok: false, stop: 0, message: '그림을 15초 안에 받지 못했다' });
		expect(page.waitForFunction).toHaveBeenCalledWith(expect.any(Function), undefined, { timeout: 15_000 });
		expect(shoot).not.toHaveBeenCalled();
	});

	it('촬영이 던지면 그 자리와 그때까지 받은 페이지 오류를 함께 알린다', async () => {
		page.evaluate.mockResolvedValue(3);
		page.waitForFunction.mockResolvedValue({ jsonValue: () => [], dispose: vi.fn() });
		const shot = await run(async (at) => {
			if (at === 1) {
				const listener = page.on.mock.calls.find(([event]) => event === 'pageerror')?.[1];
				listener(new Error('장면 오류'));
				throw new Error('촬영 중단');
			}
			return at;
		});
		expect(shot).toEqual({ ok: false, stop: 1, message: '촬영 중단; 페이지 오류: 장면 오류' });
	});
});
