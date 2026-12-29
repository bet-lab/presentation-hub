import { describe, expect, it, vi } from 'vitest';
import type { EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { edgeSegments, reachesEdge } from './picture-edge.client.ts';

type Rgb = readonly [number, number, number];
type Box = readonly [x: number, y: number, w: number, h: number];
const WHITE: Rgb = [252, 252, 253];
const DARK: Rgb = [17, 24, 39];
const BLUE: Rgb = [40, 90, 200];

/** 바탕 위에 상자를 칠한 그림. 작은 그림과 같은 비율이다 */
function picture(base: Rgb, boxes: readonly (readonly [Box, Rgb])[] = [], height = 180) {
	const width = 320;
	const data = new Uint8ClampedArray(width * height * 4);
	for (const [[left, top, w, h], color] of [[[0, 0, width, height], base] as const, ...boxes]) {
		for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) data.set([...color, 255], (y * width + x) * 4);
	}
	return { width, height, data };
}

describe('위나 아래 끝까지 찬 그림', () => {
	it.each([
		['바탕만 있다', picture(WHITE), false],
		['위가 찼다', picture(WHITE, [[[200, 0, 120, 100], BLUE]]), true],
		['아래가 찼다', picture(WHITE, [[[0, 140, 60, 40], BLUE]]), true],
		['좌우만 찼다', picture(WHITE, [[[0, 40, 320, 80], BLUE]]), false],
		['끝에 닿지 않는 그림이다', picture(WHITE, [[[40, 20, 200, 130], BLUE]]), false],
		['아래쪽에 쪽 번호만 있다', picture(WHITE, [[[300, 168, 4, 6], DARK]]), false],
		['바탕이 어둡다', picture(DARK), false],
		['어두운 바탕에서 위가 찼다', picture(DARK, [[[0, 0, 20, 60], BLUE]]), true],
		['바탕과 거의 같은 색이 끝까지 찼다', picture(WHITE, [[[0, 0, 320, 60], [244, 244, 245]]]), false],
		['끝에 닿은 선이 폭의 3%를 넘지 않는다', picture(WHITE, [[[100, 0, 9, 90], BLUE]]), false],
		['끝에 닿은 선이 폭의 3%를 넘는다', picture(WHITE, [[[100, 0, 10, 90], BLUE]]), true]
	])('%s', (_, image, expected) => {
		expect(reachesEdge(image)).toBe(expected);
	});
});

const generation = 'a'.repeat(16);
const tag = '"' + 'c'.repeat(64) + '"';
const segment = (id: string, beats: number[] = [], more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'text', sceneVersion: 1, seed: 1, props: { title: id }, beats: beats.map((at) => ({ at })), ...more });

function open(segments: SegmentJson[], h: 720 | 800 = 720): EditorView {
	const deck: DeckJson = { v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h }, theme: 'default', segments };
	return {
		deck, segment: null, chosen: [], target: null, warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: tag, revision: 1, acts: 1, library: 0, previews: {},
		generation: { id: generation, player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [{
			id: 'text', name: '제목', kind: 'slide', version: 1, fields: { title: { kind: 'text', label: '제목', description: null } },
			anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
		}] } }
	};
}

type Image = ReturnType<typeof picture>;
/** 정지 자리마다 줄 그림. 없는 자리는 missing 상태로 답한다 */
function server(view: EditorView, images: (Image | null | Promise<Image>)[], { missing = 503, stops = 200, file = 200, etag = tag } = {}) {
	const asked: number[] = [];
	const request = vi.fn<typeof fetch>(async (input, init) => {
		const url = String(input);
		if (url.includes('/stops?')) return Response.json({ generation, input: 'b'.repeat(64), stops: images.length }, { status: stops });
		if (!url.includes('/thumbnails/')) return new Response(formatDeck(view.deck), { status: file, headers: { etag } });
		const stop = Number(/thumbnails\/(\d+)/.exec(url)?.[1]);
		asked.push(stop);
		const gone = new Promise<never>((_, reject) => {
			init?.signal?.addEventListener('abort', () => { reject(new DOMException('', 'AbortError')); });
		});
		const image = await Promise.race([Promise.resolve(images[stop]), gone]);
		return image ? new Response(String(stop)) : new Response('', { status: missing });
	});
	const read = async (blob: Blob) => {
		const image = await images[Number(await blob.text())];
		if (!image) throw new Error('그림이 없다');
		return image;
	};
	return { asked, tools: { request, read } };
}
const plain = () => picture(WHITE);
const filled = () => picture(WHITE, [[[200, 0, 120, 100], BLUE]]);

describe('끝까지 찬 구간 찾기', () => {
	it('고른 구간의 멈춤점을 모두 읽고 하나라도 끝에 닿은 구간을 낸다', async () => {
		const view = open([segment('a'), segment('b', [0.5, 1]), segment('c'), segment('gone', [], { scene: 'gone' })]);
		const { tools, asked } = server(view, [plain(), plain(), filled(), plain(), filled(), null]);
		const progress = vi.fn();
		const found = await edgeSegments(view, { ids: ['a', 'b', 'gone'], signal: new AbortController().signal, progress }, tools);
		// 장면이 없는 구간은 그림이 없으니 읽지 않는다
		expect(found).toEqual({ complete: true, changed: false, ids: ['b'] });
		expect(asked).toEqual([0, 1, 2, 3]);
		expect(progress.mock.calls).toEqual([[0, 4], [1, 4], [2, 4], [3, 4], [4, 4]]);
	});

	it.each([
		['503이면 다 읽지 못했다고', 503, false],
		['409면 읽는 동안 덱이 바뀌었다고', 409, true],
		['404면 읽는 동안 덱이 바뀌었다고', 404, true]
	])('그림 하나가 %s 알리고 나머지를 그만 읽는다', async (_, missing, changed) => {
		const view = open([segment('a', [0.2, 0.4, 0.6, 0.8]), segment('b')]);
		const { tools, asked } = server(view, [filled(), null, plain(), plain(), plain(), plain()], { missing });
		const found = await edgeSegments(view, { ids: ['a', 'b'], signal: new AbortController().signal, progress: vi.fn() }, tools);
		expect(found).toMatchObject({ complete: false, changed });
		expect(asked.length).toBeLessThan(6);
	});

	it.each([
		['저장 표가 다르면 덱이 바뀐 것이다', { etag: '"' + 'd'.repeat(64) + '"' }, true],
		['정지 자리가 409면 덱이 바뀐 것이다', { stops: 409 }, true],
		['정지 자리가 422이고 다른 판이 저장됐으면 덱이 바뀐 것이다', { stops: 422, etag: '"other"' }, true],
		['정지 자리가 422이고 덱이 지워졌으면 덱이 바뀐 것이다', { stops: 422, file: 404 }, true],
		['정지 자리가 404면 덱이 바뀐 것이다', { stops: 404 }, true],
		['정지 자리가 422여도 저장한 판이 그대로면 읽지 못한 것이다', { stops: 422 }, false],
		['정지 자리가 503이면 읽지 못한 것이다', { stops: 503 }, false]
	])('시작할 때 %s', async (_, answers, changed) => {
		const view = open([segment('a')]);
		const { tools, asked } = server(view, [plain()], answers);
		expect(await edgeSegments(view, { ids: ['a'], signal: new AbortController().signal, progress: vi.fn() }, tools))
			.toEqual({ complete: false, changed, ids: [] });
		expect(asked).toEqual([]);
	});

	it('저장한 파일이 화면의 덱과 다르면 그림을 읽지 않는다', async () => {
		const view = open([segment('a')]);
		const { tools, asked } = server(open([segment('b')]), [plain()]);
		expect(await edgeSegments(view, { ids: ['a'], signal: new AbortController().signal, progress: vi.fn() }, tools))
			.toEqual({ complete: false, changed: false, ids: [] });
		expect(asked).toEqual([]);
	});

	it('거두면 받던 요청을 끊고 두 장보다 많이 한꺼번에 청하지 않는다', async () => {
		const view = open([segment('a', [0.2, 0.4, 0.6])]);
		const { tools, asked } = server(view, Array.from({ length: 4 }, () => new Promise<Image>(() => undefined)));
		const controller = new AbortController();
		const search = edgeSegments(view, { ids: ['a'], signal: controller.signal, progress: vi.fn() }, tools);
		await vi.waitFor(() => { expect(asked).toEqual([0, 1]); });
		controller.abort();
		expect(await search).toEqual({ complete: false, changed: false, ids: [] });
		expect(asked).toEqual([0, 1]);
	});

	describe('모양 그대로 가운데에 놓은 구간은 장면의 자리만 본다', () => {
		const made = { canvas: { w: 1280, h: 720 } } as const;
		// 320×200 그림에서 장면은 위에서 10줄 내려온 180줄이다
		const footer: [Box, Rgb][] = [[[20, 187, 4, 6], DARK], [[26, 189, 4, 6], DARK], [[32, 187, 4, 6], DARK], [[300, 188, 4, 5], DARK]];
		it.each([
			['여백만 있으면 닿지 않는다', [], []],
			['장면의 끝까지 찼으면 닿는다', [[[200, 10, 120, 80], BLUE]], ['a']],
			['여백에 걸친 쪽 번호와 출처 줄은 보지 않는다', footer, []],
			['출처 줄이 걸쳐도 그 옆이 찼으면 닿는다', [[[200, 100, 60, 90], BLUE], ...footer], ['a']]
		] satisfies [string, [Box, Rgb][], string[]][])('%s', async (_, boxes, ids) => {
			const view = open([segment('a', [], made)], 800);
			const { tools } = server(view, [picture(WHITE, boxes, 200)]);
			expect(await edgeSegments(view, { ids: ['a'], signal: new AbortController().signal, progress: vi.fn() }, tools))
				.toEqual({ complete: true, changed: false, ids });
		});
	});
});
