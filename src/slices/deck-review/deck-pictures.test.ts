/** 견준 커밋의 덱에서 구간과 멈춤점의 그림 주소를 찾는다. */
import { expect, it, vi } from 'vitest';
import { openDeckPictures } from './deck-pictures.client.ts';

const side = (id: string, first: number, count: number) => ({ number: 1, first, count, segment: { id, scene: 'rule', props: {}, beats: [] } });
const stops = (dropped: string[] = []) => Response.json({ title: '발표', canvas: { w: 1280, h: 720 }, stops: 6, generation: 'gen 1', input: 'x', dropped });
const deck = Response.json({
	title: '발표', canvas: { w: 1280, h: 720 }, theme: 'plain',
	segments: [{ id: 'a', beats: [{}, {}] }, { id: 'b', beats: [] }, { id: 'c', beats: [{}] }]
});

function open(replies: Record<string, Response | Error>, workspace: string | null = 'new look') {
	const request = vi.fn(async (url: string | URL | Request) => {
		const reply = replies[String(url)];
		if (!reply) throw new Error('준비하지 않은 주소: ' + String(url));
		if (reply instanceof Error) throw reply;
		return reply;
	});
	return openDeckPictures({ base: '/hub', workspace, deck: 'talk', commit: 'c1', request, signal: new AbortController().signal });
}

it('라이브와 실험의 그림을 견준 커밋과 읽은 세대로 청한다', async () => {
	const live = await open({ '/hub/decks/talk/stops?at=c1': stops() }, null);
	expect(live?.address(side('a', 0, 3), 1)).toBe('/hub/decks/talk/thumbnails/1?generation=gen+1&at=c1');
	const trial = await open({ '/hub/w/new%20look/decks/talk/stops?at=c1': stops() });
	expect(trial?.address(side('c', 4, 2), 1)).toBe('/hub/w/new%20look/decks/talk/thumbnails/5?generation=gen+1&at=c1');
	// 다른 쪽에만 있는 멈춤점에서는 마지막 그림에 머문다
	expect(trial?.address(side('b', 3, 1), 2)).toBe('/hub/w/new%20look/decks/talk/thumbnails/3?generation=gen+1&at=c1');
});

it('읽을 수 없어 뺀 구간이 있으면 원문에서 센 자리에서 그만큼 당긴다', async () => {
	const pictures = await open({ '/hub/w/new%20look/decks/talk/stops?at=c1': stops(['a']), '/hub/api/w/new%20look/decks/talk/history/c1': deck });
	expect(pictures?.address(side('a', 0, 3), 0)).toBeNull();
	expect(pictures?.address(side('b', 3, 1), 0)).toContain('/thumbnails/0?');
	expect(pictures?.address(side('c', 4, 2), 1)).toContain('/thumbnails/2?');
});

it('덱을 열지 못했거나 답의 꼴이 다르면 null이다', async () => {
	const url = '/hub/w/new%20look/decks/talk/stops?at=c1';
	for (const reply of [new Response('', { status: 422 }), new Error('끊김'), Response.json({}), stops(['a'])]) {
		expect(await open({ [url]: reply })).toBeNull();
	}
});
