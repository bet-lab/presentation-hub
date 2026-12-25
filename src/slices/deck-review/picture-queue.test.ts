/** 그림은 한 번에 두 장만 받고, 지금 보는 것을 먼저 받는다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPictures, type PictureResult } from './picture-queue.client.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const settle = () => vi.advanceTimersByTimeAsync(0);

function queue(keep = 80) {
	const waiting = new Map<string, (reply: Response | Error) => void>();
	const asked: string[] = [];
	const dropped: string[] = [];
	const request = vi.fn((url: string | URL | Request) => {
		const { promise, resolve, reject } = Promise.withResolvers<Response>();
		asked.push(String(url));
		waiting.set(String(url), (reply) => { if (reply instanceof Error) reject(reply); else resolve(reply); });
		return promise;
	});
	const pictures = createPictures({ request, keep, draw: (blob) => 'blob:' + blob.size + ':' + asked.length, drop: (url) => dropped.push(url) });
	const answer = async (url: string, reply: Response | Error = new Response('png')) => {
		waiting.get(url)?.(reply);
		await settle();
	};
	const want = (url: string, rank: number) => {
		const got: PictureResult[] = [];
		return { got, release: pictures.want(url, rank, (result) => got.push(result)) };
	};
	return { pictures, asked, dropped, answer, want };
}

it('두 장까지만 받고, 줄에서는 앞선 차례를 먼저 고른다', async () => {
	const { asked, answer, want } = queue();
	want('compare-1', 3);
	want('compare-2', 3);
	await settle();
	want('compare-3', 3);
	want('list-1', 2);
	want('list-2', 2);
	want('shown', 0);
	await settle();
	expect(asked).toEqual(['compare-1', 'compare-2']);
	await answer('compare-1');
	expect(asked.slice(2)).toEqual(['shown']);
	// 줄을 선 뒤에 다른 자리에서 먼저 찾으면 그 차례로 올라간다
	const raised = want('compare-3', 1);
	await answer('compare-2');
	expect(asked.slice(3)).toEqual(['compare-3']);
	raised.release();
	await answer('shown');
	await answer('compare-3');
	expect(asked.slice(4)).toEqual(['list-1', 'list-2']);
});

it('같은 그림은 한 번만 받아 나누고, 받은 그림은 바로 준다', async () => {
	const { asked, answer, want } = queue();
	const [one, two] = [want('same', 2), want('same', 0)];
	await settle();
	expect(asked).toEqual(['same']);
	await answer('same');
	expect(one.got).toHaveLength(1);
	expect(two.got).toEqual(one.got);
	expect(want('same', 0).got).toEqual(one.got);
	expect(asked).toEqual(['same']);
});

it('놓은 그림은 줄에서 빼고, 받는 중이던 것은 끝까지 받아 둔다', async () => {
	const { asked, answer, want } = queue();
	const running = want('running', 2);
	want('other', 2);
	const queued = want('queued', 2);
	await settle();
	running.release();
	queued.release();
	await answer('running');
	expect(running.got).toEqual([]);
	expect(asked).toEqual(['running', 'other']);
	expect(want('running', 0).got).toHaveLength(1);
});

it('보지 않는 그림을 정한 수까지만 두고 오래된 것부터 버린다', async () => {
	const { answer, want, dropped } = queue(2);
	const kept = want('kept', 0);
	await settle();
	await answer('kept');
	for (const url of ['a', 'b', 'c']) {
		const { release } = want(url, 2);
		await settle();
		await answer(url);
		release();
	}
	expect(dropped).toHaveLength(1);
	expect(want('c', 0).got).toHaveLength(1);
	expect(dropped).not.toContain(Object(kept.got[0]).url);
});

it('잠깐 그리지 못한 그림은 자리를 비우고 기다렸다 다시 받는다', async () => {
	const { asked, answer, want } = queue();
	const busy = want('busy', 0);
	want('other', 2);
	want('next', 2);
	await settle();
	await answer('busy', new Response('', { status: 503 }));
	expect(asked).toEqual(['busy', 'other', 'next']);
	await answer('other', new Error('끊김'));
	await answer('next');
	expect(asked).toHaveLength(3);
	await vi.advanceTimersByTimeAsync(1200);
	expect(asked.slice(3)).toEqual(['busy', 'other']);
	await answer('busy');
	expect(busy.got).toMatchObject([{ url: expect.stringContaining('blob:') }]);
});

it('여러 번 못 받으면 실패를 알리고, 다시 청하면 처음부터 받는다', async () => {
	const { asked, answer, want } = queue();
	const broken = want('broken', 0);
	await settle();
	for (let tries = 0; tries < 4; tries++) {
		await answer('broken', new Response('', { status: 503 }));
		await vi.advanceTimersByTimeAsync(1200);
	}
	expect(broken.got).toEqual(['failed']);
	expect(asked).toHaveLength(4);
	const again = want('broken', 0);
	await settle();
	await answer('broken');
	expect(again.got).toHaveLength(1);
	expect(asked).toHaveLength(5);
});

it('세대가 바뀐 그림은 다시 받지 않고 알린다', async () => {
	const { asked, answer, want } = queue();
	const [old, missing] = [want('old', 0), want('missing', 0)];
	await settle();
	await answer('old', new Response('', { status: 409 }));
	await answer('missing', new Response('', { status: 404 }));
	await vi.advanceTimersByTimeAsync(5000);
	expect(old.got).toEqual(['changed']);
	expect(missing.got).toEqual(['failed']);
	expect(asked).toHaveLength(2);
});

it('화면을 떠나면 받던 것을 멈추고 만든 주소를 모두 버린다', async () => {
	const { pictures, answer, want, dropped } = queue();
	want('done', 0);
	const late = want('late', 0);
	await settle();
	await answer('done');
	pictures.dispose();
	await answer('late');
	expect(late.got).toEqual([]);
	expect(dropped).toHaveLength(1);
});
