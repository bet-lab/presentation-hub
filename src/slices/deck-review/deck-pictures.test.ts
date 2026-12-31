/** 덱의 맨 위 판에서 구간과 멈춤점의 그림 주소를 찾는다. */
import { expect, it, vi } from 'vitest';
import { openDeckPictures } from './deck-pictures.client.ts';

const side = (id: string, first: number, count: number) => ({ number: 1, first, count, segment: { id, scene: 'rule', props: {}, beats: [] } });
const stops = (dropped: string[] = []) => Response.json({ title: '발표', canvas: { w: 1280, h: 720 }, stops: 6, generation: 'gen 1', input: 'x', dropped });
const deck = Response.json({
	title: '발표', canvas: { w: 1280, h: 720 }, theme: 'plain',
	segments: [{ id: 'a', beats: [{}, {}] }, { id: 'b', beats: [] }, { id: 'c', beats: [{}] }]
});

// 견준 커밋은 다른 덱의 저장일 수 있다. 판의 주소는 그 덱을 바꾼 커밋만 받는다.
const history = (versions = [{ commit: 'c1', tag: '"t1"' }, { commit: 'c0', tag: '"t0"' }]) => Response.json({ versions, more: null });
const [LIVE, TRIAL] = ['/hub/api/decks/talk/history', '/hub/api/w/new%20look/decks/talk/history'];

function open(replies: Record<string, Response | Error>, workspace: string | null = 'new look') {
	const request = vi.fn(async (url: string | URL | Request) => {
		const reply = replies[String(url)];
		if (!reply) throw new Error('준비하지 않은 주소: ' + String(url));
		if (reply instanceof Error) throw reply;
		return reply;
	});
	return openDeckPictures({ base: '/hub', workspace, deck: 'talk', request, signal: new AbortController().signal });
}

it('라이브와 실험의 그림을 덱을 마지막으로 바꾼 커밋과 읽은 세대로 청한다', async () => {
	const live = await open({ [LIVE]: history(), '/hub/decks/talk/stops?at=c1': stops() }, null);
	expect(live?.generation).toBe('gen 1');
	expect(live?.address(side('a', 0, 3), 1)).toBe('/hub/decks/talk/thumbnails/1?generation=gen+1&at=c1');
	const trial = await open({ [TRIAL]: history(), '/hub/w/new%20look/decks/talk/stops?at=c1': stops() });
	expect(trial?.address(side('c', 4, 2), 1)).toBe('/hub/w/new%20look/decks/talk/thumbnails/5?generation=gen+1&at=c1');
	// 다른 쪽에만 있는 멈춤점에서는 마지막 그림에 머문다
	expect(trial?.address(side('b', 3, 1), 2)).toBe('/hub/w/new%20look/decks/talk/thumbnails/3?generation=gen+1&at=c1');
});

it('읽을 수 없어 뺀 구간이 있으면 원문에서 센 자리에서 그만큼 당긴다', async () => {
	const pictures = await open({ [TRIAL]: history(), '/hub/w/new%20look/decks/talk/stops?at=c1': stops(['a']), '/hub/api/w/new%20look/decks/talk/history/c1': deck });
	expect(pictures?.address(side('a', 0, 3), 0)).toBeNull();
	expect(pictures?.address(side('b', 3, 1), 0)).toContain('/thumbnails/0?');
	expect(pictures?.address(side('c', 4, 2), 1)).toContain('/thumbnails/2?');
});

it('덱을 열지 못했거나 답의 꼴이 다르면 null이다', async () => {
	const url = '/hub/w/new%20look/decks/talk/stops?at=c1';
	for (const reply of [new Response('', { status: 422 }), new Error('끊김'), Response.json({}), stops(['a'])]) {
		expect(await open({ [TRIAL]: history(), [url]: reply })).toBeNull();
	}
});

it('덱의 판을 찾지 못했거나 맨 위가 지운 판이면 열지 않는다', async () => {
	const url = '/hub/w/new%20look/decks/talk/stops?at=c1';
	for (const reply of [new Response('', { status: 503 }), history([]), history([{ commit: 'c1', tag: '' }]), Response.json({})]) {
		expect(await open({ [TRIAL]: reply, [url]: stops() })).toBeNull();
	}
});

it('제외한 장의 그림을 다른 장으로 대신하지 않고 뒤에 남은 장의 멈춤점을 찾는다', async () => {
	const live = await open({ [LIVE]: history(), '/hub/decks/talk/stops?at=c1': Response.json({
		generation: 'gen', dropped: [], sourceStops: [0, 1, 2, 4, 5]
	}) }, null);
	expect(live?.address(side('b', 3, 1), 0)).toBeNull();
	expect(live?.address(side('c', 4, 2), 1)).toContain('/thumbnails/4?');
});
