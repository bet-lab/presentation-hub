import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDeckList, revealWhenSlow, SKELETON_DELAY_MS } from './list-load.client.ts';

/** 시험이 끝내라고 할 때 끝나는 받기 */
const held = <T>(): { pending: Promise<T>; settle(value: T): void; fail(error: Error): void } => {
	let settle: (value: T) => void = () => {};
	let fail: (error: Error) => void = () => {};
	const pending = new Promise<T>((resolve, reject) => {
		settle = resolve;
		fail = reject;
	});
	return { pending, settle, fail };
};

describe('뼈대', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('목록이 300ms 안에 오면 뼈대를 띄우지 않고, 넘으면 띄운다', async () => {
		expect(SKELETON_DELAY_MS).toBe(300);

		const quick = held<string>();
		const quickSlow = vi.fn();
		const quickDone = revealWhenSlow(quick.pending, { win: window, slow: quickSlow });
		await vi.advanceTimersByTimeAsync(299);
		quick.settle('목록');
		expect(await quickDone).toBe('목록');
		await vi.advanceTimersByTimeAsync(1000);
		expect(quickSlow).not.toHaveBeenCalled();
		// 끝난 받기는 타이머를 남기지 않는다
		expect(vi.getTimerCount()).toBe(0);

		const late = held<string>();
		const lateSlow = vi.fn();
		const lateDone = revealWhenSlow(late.pending, { win: window, slow: lateSlow });
		await vi.advanceTimersByTimeAsync(299);
		expect(lateSlow).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(lateSlow).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1000);
		late.settle('늦은 목록');
		expect(await lateDone).toBe('늦은 목록');
		expect(lateSlow).toHaveBeenCalledTimes(1);
	});

	it('받기가 실패해도 그 실패를 그대로 돌려주고 타이머를 걷는다', async () => {
		const failing = held<string>();
		const slow = vi.fn();
		const done = revealWhenSlow(failing.pending, { win: window, slow });
		failing.fail(new Error('끊김'));
		await expect(done).rejects.toThrow('끊김');
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(slow).not.toHaveBeenCalled();
	});
});

describe('목록 받기', () => {
	const list = { decks: [], unreadable: [{ id: 'broken', errors: [] }] };
	const respond =
		(body: unknown, init: ResponseInit = {}) =>
		async (): Promise<Response> =>
			new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });

	it('받은 주소의 목록을 받아 읽는다', async () => {
		const asked: string[] = [];
		const fetch = async (input: string): Promise<Response> => {
			asked.push(input);
			return respond(list)();
		};
		expect(await loadDeckList({ url: '/hub/decks.json', fetch })).toEqual(list);
		expect(asked).toEqual(['/hub/decks.json']);
	});

	it('200 이 아닌 답, 꼴이 틀린 답, JSON 이 아닌 답, 닿지 못한 요청은 받지 못한 것이다', async () => {
		const url = '/decks.json';
		expect(await loadDeckList({ url, fetch: respond(list, { status: 500 }) })).toBeNull();
		expect(await loadDeckList({ url, fetch: respond(list, { status: 202 }) })).toBeNull();
		expect(await loadDeckList({ url, fetch: respond({ decks: [] }) })).toBeNull();
		expect(await loadDeckList({ url, fetch: respond('<html>') })).toBeNull();
		expect(
			await loadDeckList({
				url,
				fetch: async () => {
					throw new TypeError('Failed to fetch');
				}
			})
		).toBeNull();
	});
});
