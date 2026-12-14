import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextFrame } from './core.ts';

// 문서의 보임 상태와 rAF 를 시험이 쥔다. jsdom 의 rAF 는 실제 시계로 돌아서 차례를 고정할 수 없다.
let visibility: DocumentVisibilityState = 'visible';
let frames: Map<number, FrameRequestCallback> = new Map();
let cancelled: number[] = [];
let nextId = 1;

const runFrames = (): void => {
	const pending = [...frames.values()];
	frames.clear();
	for (const callback of pending) callback(0);
};

const setVisibility = (state: DocumentVisibilityState): void => {
	visibility = state;
	document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
	visibility = 'visible';
	frames = new Map();
	cancelled = [];
	nextId = 1;
	vi.useFakeTimers();
	vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
		const id = nextId;
		nextId += 1;
		frames.set(id, callback);
		return id;
	});
	vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
		cancelled.push(id);
		frames.delete(id);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

// 약속이 끝났는지 본다. 마이크로태스크를 비운 뒤의 상태다.
const settled = async (promise: Promise<void>): Promise<boolean> => {
	let done = false;
	void promise.then(() => {
		done = true;
	});
	await vi.advanceTimersByTimeAsync(0);
	return done;
};

describe('nextFrame', () => {
	it('nextFrame 은 다음 프레임 뒤에 끝난다', async () => {
		const promise = nextFrame();
		expect(frames.size).toBe(1);
		// 프레임이 오기 전에는 시간이 흘러도 끝나지 않는다
		await vi.advanceTimersByTimeAsync(1000);
		expect(await settled(promise)).toBe(false);

		runFrames();
		// rAF 콜백 안에서는 아직 그려지지 않았다. 한 턴 뒤에 끝난다.
		let done = false;
		void promise.then(() => {
			done = true;
		});
		await Promise.resolve();
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(0);
		expect(done).toBe(true);
	});

	it('문서가 숨어 있으면 rAF 를 기다리지 않고 끝난다', async () => {
		visibility = 'hidden';
		const promise = nextFrame();
		expect(frames.size).toBe(0);
		await vi.advanceTimersByTimeAsync(15);
		expect(await settled(promise)).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(await settled(promise)).toBe(true);
	});

	it('rAF 를 기다리는 사이에 문서가 숨으면(visibilitychange) 끝나고 건 듣기를 걷는다', async () => {
		const add = vi.spyOn(document, 'addEventListener');
		const remove = vi.spyOn(document, 'removeEventListener');
		const promise = nextFrame();
		expect(frames.size).toBe(1);
		const listening = add.mock.calls.filter(([type]) => type === 'visibilitychange');
		expect(listening).toHaveLength(1);

		setVisibility('hidden');
		expect(await settled(promise)).toBe(true);
		// 건 rAF 는 무르고, 듣기는 건 것과 같은 함수로 걷는다
		expect(cancelled).toEqual([1]);
		expect(frames.size).toBe(0);
		const removed = remove.mock.calls.filter(([type]) => type === 'visibilitychange');
		expect(removed).toHaveLength(1);
		expect(removed[0]?.[1]).toBe(listening[0]?.[1]);
	});

	it('보이는 채로 visibilitychange 가 오면 계속 기다린다', async () => {
		const promise = nextFrame();
		setVisibility('visible');
		expect(await settled(promise)).toBe(false);
		runFrames();
		expect(await settled(promise)).toBe(true);
	});

	it('프레임으로 끝날 때도 건 듣기를 걷는다', async () => {
		const add = vi.spyOn(document, 'addEventListener');
		const remove = vi.spyOn(document, 'removeEventListener');
		const promise = nextFrame();
		runFrames();
		expect(await settled(promise)).toBe(true);
		const listening = add.mock.calls.filter(([type]) => type === 'visibilitychange');
		const removed = remove.mock.calls.filter(([type]) => type === 'visibilitychange');
		expect(listening).toHaveLength(1);
		expect(removed).toHaveLength(1);
		expect(removed[0]?.[1]).toBe(listening[0]?.[1]);
		// 끝난 뒤에 문서가 숨어도 아무 일도 없다
		setVisibility('hidden');
		expect(cancelled).toEqual([]);
	});
});
