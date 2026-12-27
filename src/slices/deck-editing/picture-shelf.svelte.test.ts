/** 그림을 두 장씩 받고, 저장과 겹친 답만 조용히 다시 청하며, 오래된 그림을 버리는지 본다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPictureShelf } from './picture-shelf.client.ts';
import { shelf as tabShelf } from './picture-shelf.svelte.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const picture = () => new Response('그림');
const shot = (key: string) => ({ key, url: '/' + key });

function setup() {
	const asked: { url: string; answer: (response: Response | Error) => Promise<void> }[] = [];
	const dropped: string[] = [];
	let made = 0;
	const shelf = createPictureShelf({
		kept: new Map(), failed: new Set(),
		request: (url) => new Promise((resolve, reject) => asked.push({
			url: String(url),
			async answer(response) {
				if (response instanceof Error) reject(response);
				else resolve(response);
				await vi.advanceTimersByTimeAsync(0);
			}
		})),
		keep: () => 'blob:' + ++made, drop: (url) => { dropped.push(url); }
	});
	return { shelf, asked, dropped, urls: () => asked.map(({ url }) => url) };
}

describe('그림을 받는 차례', () => {
	it('한꺼번에 두 장만 청하고, 보이는 것, 버전을 바꾸면 보일 것, 멀리 있는 것의 차례로 받는다', async () => {
		const { shelf, asked, urls } = setup();
		for (const key of ['f1', 'f2', 'f3']) shelf.want(shot(key), 'far');
		shelf.want(shot('n1'), 'next');
		for (const key of ['s1', 's2']) shelf.want(shot(key), 'seen');
		expect(urls()).toEqual(['/f1', '/f2']);
		await asked[0].answer(picture());
		await asked[1].answer(picture());
		expect(urls()).toEqual(['/f1', '/f2', '/s1', '/s2']);
		expect([shelf.get('f1'), shelf.get('f2'), shelf.get('s1')]).toEqual(['blob:1', 'blob:2', undefined]);
		await asked[2].answer(picture());
		await asked[3].answer(picture());
		expect(urls().slice(4)).toEqual(['/n1', '/f3']);
	});

	it('멀리 있던 자리가 보이게 되면 먼저 받고, 다시 멀어져도 청한 것을 잊지 않는다', async () => {
		const { shelf, asked, urls } = setup();
		for (const key of ['a', 'b', 'c', 'd']) shelf.want(shot(key), 'far');
		const away = shelf.want(shot('d'), 'seen');
		await asked[0].answer(picture());
		expect(urls()).toEqual(['/a', '/b', '/d']);
		away();
		await asked[2].answer(new Response(null, { status: 503 }));
		expect(shelf.failed('d')).toBe(true);
		shelf.want(shot('d'), 'seen');
		expect(shelf.failed('d')).toBe(true);
	});

	it('이름만 달라진 그림은 새 그림이 올 때까지 앞 그림을 대신 보인다', async () => {
		const { shelf, asked } = setup();
		shelf.want(shot('old'), 'seen');
		shelf.stand('new', 'old');
		expect(shelf.first('new'), '앞 그림도 아직 받지 못했다').toBeNull();
		await asked[0].answer(picture());
		shelf.stand('new', 'old');
		expect(shelf.first('new')).toEqual({ key: 'old', url: 'blob:1' });
		expect(shelf.get('new')).toBeUndefined();
		// 새 그림이 오기 전에 또 옮겨도 처음 그림을 보인다
		shelf.stand('newer', 'new');
		expect(shelf.first('newer')).toEqual({ key: 'old', url: 'blob:1' });
		shelf.want(shot('new'), 'seen');
		await asked[1].answer(picture());
		expect(shelf.first('new')).toEqual({ key: 'new', url: 'blob:2' });
	});

	it('받은 그림은 다시 청하지 않고, 받을 곳이 아직 없는 그림은 청하지 않는다', async () => {
		const { shelf, asked, urls } = setup();
		shelf.want(shot('a'), 'seen')();
		await asked[0].answer(picture());
		shelf.want(shot('a'), 'seen');
		shelf.want({ key: 'b', url: null }, 'seen');
		expect(urls()).toEqual(['/a']);
		expect(shelf.get('a')).toBe('blob:1');
	});

	it('보이지 않게 된 것은 청하기 전에 거둔다. 이미 청한 것은 받아 둔다', async () => {
		const { shelf, asked, urls } = setup();
		const leave = ['a', 'b', 'c', 'd'].map((key) => shelf.want(shot(key), 'seen'));
		leave[0]();
		leave[2]();
		await asked[0].answer(picture());
		expect(shelf.get('a')).toBe('blob:1');
		expect(urls()).toEqual(['/a', '/b', '/d']);
	});
});

describe('받지 못한 그림', () => {
	it('저장과 겹친 답이면 쉬었다가 다시 청하고, 받을 때까지 실패로 알리지 않는다', async () => {
		const { shelf, asked } = setup();
		shelf.want(shot('a'), 'seen');
		await asked[0].answer(new Response(null, { status: 409 }));
		expect(shelf.failed('a')).toBe(false);
		expect(asked).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(600);
		await asked[1].answer(picture());
		expect(shelf.get('a')).toBe('blob:1');
	});

	it('끝내 저장된 덱에 없으면 실패로 알리고, 다시 청하라고 하면 처음부터 청한다', async () => {
		const { shelf, asked } = setup();
		shelf.want(shot('a'), 'seen');
		for (let at = 0; at < 8; at++) {
			expect(shelf.failed('a')).toBe(false);
			await asked[at].answer(new Response(null, { status: 409 }));
			await vi.advanceTimersByTimeAsync(600 * (at + 1));
		}
		expect(asked).toHaveLength(8);
		expect(shelf.failed('a')).toBe(true);
		shelf.retry('a');
		expect(shelf.failed('a')).toBe(false);
		await asked[8].answer(picture());
		expect(shelf.get('a')).toBe('blob:1');
	});

	it('그 밖의 실패와 끊긴 연결은 바로 알리고 스스로 되풀이하지 않는다', async () => {
		const { shelf, asked } = setup();
		for (const key of ['a', 'b', 'c']) shelf.want(shot(key), 'seen');
		await asked[0].answer(new Response(null, { status: 503 }));
		await asked[1].answer(new Error('끊겼다'));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(['a', 'b', 'c'].map(shelf.failed)).toEqual([true, true, false]);
		expect(asked).toHaveLength(3);
		shelf.retry();
		await asked[2].answer(picture());
		expect(asked.map(({ url }) => url)).toEqual(['/a', '/b', '/c', '/a', '/b']);
	});

	it('저장을 마쳐 받을 곳이 바뀌었거나 다시 보게 되면 앞의 실패를 잊고 청한다', async () => {
		const { shelf, asked, urls } = setup();
		const leave = shelf.want(shot('a'), 'seen');
		await asked[0].answer(new Response(null, { status: 503 }));
		expect(shelf.failed('a')).toBe(true);
		shelf.want({ key: 'a', url: '/a?다음' }, 'seen');
		expect(shelf.failed('a')).toBe(false);
		await asked[1].answer(new Response(null, { status: 503 }));
		leave();
		expect(shelf.failed('a')).toBe(true);
		expect(urls()).toEqual(['/a', '/a?다음']);
	});

	it('아무도 보지 않게 된 실패는 남기지 않아, 다시 보면 청한다', async () => {
		const { shelf, asked, urls } = setup();
		const leave = shelf.want(shot('a'), 'seen');
		await asked[0].answer(new Response(null, { status: 503 }));
		leave();
		expect(shelf.failed('a')).toBe(false);
		shelf.want(shot('a'), 'seen');
		expect(urls()).toEqual(['/a', '/a']);
	});
});

it('효과 안에서 청한 그림이 실패해도 그 효과가 다시 돌아 끝없이 청하지 않는다', async () => {
	const asked: string[] = [];
	vi.stubGlobal('fetch', (url: string) => {
		asked.push(url);
		return Promise.resolve(new Response(null, { status: 503 }));
	});
	let runs = 0;
	let failures = 0;
	const stop = $effect.root(() => {
		for (const key of ['effect-a', 'effect-b']) {
			$effect(() => {
				runs++;
				return tabShelf.want(shot(key), 'seen');
			});
			$effect(() => { if (tabShelf.failed(key)) failures++; });
		}
	});
	await vi.advanceTimersByTimeAsync(5000);
	// 실패를 읽는 효과만 다시 돈다.
	expect([runs, failures, asked]).toEqual([2, 2, ['/effect-a', '/effect-b']]);
	stop();
});

it('화면에 놓이지 않은 그림은 300장까지만 두고 오래된 것부터 버린다. 놓인 그림은 버리지 않고, 내리면 가장 새것으로 친다', async () => {
	const { shelf, asked, dropped } = setup();
	const release = shelf.hold('k0');
	for (let at = 0; at < 303; at++) {
		shelf.want(shot('k' + at), 'next');
		await asked[at].answer(picture());
	}
	expect(dropped).toEqual(['blob:2', 'blob:3']);
	release();
	shelf.want(shot('more'), 'next');
	await asked[303].answer(picture());
	expect(shelf.get('k0')).toBe('blob:1');
	expect(dropped).toEqual(['blob:2', 'blob:3', 'blob:4', 'blob:5']);
});
