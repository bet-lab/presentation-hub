// iframe의 실제 창 식별자와 postMessage 수신 경계에서 편집 입력의 수명을 검사한다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeckJson } from './format.wire.ts';
import { createDeckPreview, logicalPoint, projectPoint, type MissingValueJson, type PreviewMessageJson, type PreviewState, type PreviewTargetJson } from './preview.client.ts';

const id = '0123456789abcdef';
const player = '/g/' + id + '/player.html';
const generation = { id, player, scenes: {}, themes: {}, sceneMetas: { scenes: [] } };
const deck: DeckJson = {
	v: 1, id: 'demo', title: '작은 규칙', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '작은 규칙' }, beats: [] }]
};
const target = { segment: 'one', beat: 0 };
const layout = { batch: 1, s: 0.6, ox: 66.5, oy: 0, width: 901, height: 480, dpr: 2 };
const mark = 'f'.repeat(32);
const disposals: (() => void)[] = [];

afterEach(() => {
	for (const dispose of disposals.splice(0)) dispose();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/** 실제 메시지 형태와 대상 출처를 기록하고 그 요청의 응답 전달 순서를 시험이 정한다. */
function open(files?: (segments: readonly unknown[]) => ReadonlyMap<string, Blob>) {
	const frame = document.createElement('iframe');
	frame.src = player;
	document.body.append(frame);
	const source = frame.contentWindow;
	if (!source) throw new Error('틀이 없다');
	const requests: PreviewMessageJson[] = [];
	vi.spyOn(source, 'postMessage').mockImplementation((value: PreviewMessageJson, origin: unknown) => {
		expect(origin).toBe(location.origin);
		requests.push(value);
	});
	const states: PreviewState[] = [];
	const missed: (readonly MissingValueJson[])[] = [];
	const connect = () => {
		const bridge = createDeckPreview({ frame, generation, publish: (state) => states.push(state), missed: (next) => missed.push(next), files, timeoutMs: 1000 });
		disposals.push(bridge.dispose);
		bridge.show(deck, target);
		return bridge;
	};
	const reply = (data: unknown, from: Window = source, origin = location.origin) =>
		window.dispatchEvent(new MessageEvent('message', { source: from, origin, data }));
	const ready = (document = mark) => reply({ type: 'preview-ready', seq: requests.at(-1)?.seq, generation: id, document });
	const result = () => {
		const request = requests.at(-1);
		if (request?.type !== 'preview') throw new Error('그림 요청이 없다');
		const { seq, document, load } = request;
		return { type: 'preview-drawn', generation: id, document, seq, load, layout, at: 0, segment: 'one', progress: 0, time: 0,
			transition: null, warnings: [] };
	};
	return { frame, bridge: connect(), connect, requests, states, missed, reply, ready, result };
}

describe('편집기 창의 미리보기', () => {
	it('첫 문서를 읽는 중에도 마지막 입력을 잃지 않고 그릴 때 배치가 달라지면 취소한다', () => {
		const h = open();
		const interim = { segment: 'one', progress: 0.2 };
		h.bridge.preview(deck, interim);
		h.frame.dispatchEvent(new Event('load'));
		h.ready();
		expect(h.requests.at(-1)).toMatchObject({ target: interim });
		h.reply({ ...h.result(), progress: 0.2 });
		h.bridge.preview(deck, interim);
		h.reply({ ...h.result(), progress: 0.2, layout: { ...layout, batch: 2, dpr: 1 } });
		expect(h.requests.at(-1)).toMatchObject({ target });
	});

	it('쓰지 않는 버전은 틀에 보내지 않고, 그 덱에서 눈금만 바뀌면 덱을 다시 보내지 않는다', () => {
		const h = open();
		h.frame.dispatchEvent(new Event('load'));
		h.ready();
		const [one] = deck.segments;
		const look = { scene: 'title', sceneVersion: 1, seed: 2, props: { title: '쓰지 않는 글' }, beats: [] };
		const versions: DeckJson = { ...deck, segments: [{ ...one, takes: [{ id: 'a', name: '지금', use: true }, { id: 'b', name: '다른 것', ...look }] }] };
		h.bridge.show(versions, target);
		expect(h.requests.at(-1)).toMatchObject({ input: { deck } });
		expect(JSON.stringify(h.requests)).not.toContain('쓰지 않는 글');
		h.bridge.show(versions, { segment: 'one', progress: 0.3 });
		expect(h.requests.at(-1)).not.toHaveProperty('input');
	});

	it('저장하지 않은 파일은 보이는 구간의 것만 싣고, 저장한 뒤에는 그림을 두었다가 다음에 그릴 때 뺀다', () => {
		const ref = 'media:' + 'a'.repeat(64);
		const file = new Blob(['그림'], { type: 'image/png' });
		const waiting = new Map([[ref, file]]);
		const asked: (readonly unknown[])[] = [];
		const h = open((segments) => { asked.push(segments); return new Map(waiting); });
		h.frame.dispatchEvent(new Event('load'));
		h.ready();
		expect(h.requests.at(-1)).toMatchObject({ input: { files: { [ref]: file } } });
		// 쓰지 않는 버전의 파일은 그릴 일이 없다.
		const [one] = deck.segments;
		const takes = [{ id: 'a', name: '지금', use: true as const }, { id: 'b', name: '다른 것', scene: 'title', sceneVersion: 1, seed: 1, props: {}, beats: [] }];
		const shown = { ...deck, segments: [{ ...one, takes }] };
		h.bridge.show(shown, target);
		expect(JSON.stringify(asked.at(-1))).not.toContain('다른 것');
		// 저장이 끝나도 보이던 그림은 다시 그리지 않고, 다음에 그릴 때 파일 없이 덱을 새로 보낸다.
		const fetched: string[] = [];
		vi.stubGlobal('Image', function () { return { set src(url: string) { fetched.push(url); } }; });
		const count = h.requests.length;
		waiting.clear();
		h.bridge.stored();
		expect(h.requests).toHaveLength(count);
		expect(fetched).toEqual(['/media/' + 'a'.repeat(64)]);
		h.bridge.preview(shown, { segment: 'one', progress: 0.5 });
		expect(h.requests.at(-1)).toHaveProperty('input.deck');
		expect(h.requests.at(-1)).not.toHaveProperty('input.files');
	});

	it('다른 창·출처·문서·세대·덱·그림, 늦은 실패와 중복을 무시한다', () => {
		const h = open();
		h.ready();
		const good = h.result();
		h.reply(good, window);
		h.reply(good, undefined, 'https://elsewhere.test');
		for (const patch of [{ seq: good.seq + 1 }, { generation: 'a'.repeat(16) }, { document: 'b'.repeat(32) },
			{ load: good.load - 1 }, { segment: 'other' }]) h.reply({ ...good, ...patch });
		expect(h.states.at(-1)?.pending).toBe(true);
		h.reply(good);
		h.reply({ ...good, type: 'preview-failed', message: '늦은 실패' });
		h.reply({ ...good, time: 5 });
		expect(h.states.at(-1)?.result).toEqual(good);
		h.bridge.preview(deck, { segment: 'one', progress: 0.6 });
		const old = h.result();
		h.bridge.cancel();
		h.reply({ ...old, progress: 0.6 });
		expect(h.states.at(-1)?.pending).toBe(true);
		expect(h.requests.at(-1)).toMatchObject({ target, load: good.load });
		expect(h.requests.at(-1)).not.toHaveProperty('input');
	});

	it('걸지 못한 값은 순번이 지난 답이어도 같은 문서의 마지막 것을 내고, 문서가 바뀌면 빈 것으로 시작한다', () => {
		const h = open();
		h.ready();
		const good = h.result();
		h.reply(good);
		const missing = [{ segment: 'one', item: 1, font: null }];
		const told = { type: 'values-missing', seq: good.seq, generation: id, document: good.document, load: good.load, missing };
		h.bridge.preview(deck, { segment: 'one', progress: 0.6 });
		h.reply(told);
		h.reply({ ...told, document: 'b'.repeat(32), missing: [] });
		h.reply({ ...told, generation: 'a'.repeat(16), missing: [] });
		expect(h.missed).toEqual([[], missing]);
		expect(h.states.at(-1)?.pending).toBe(true);
		h.bridge.retry();
		h.ready('1'.repeat(32));
		h.reply(told);
		expect(h.missed.slice(2)).toEqual([[]]);
	});

	it('응답을 잃어도 새 입력을 보내며 시간이 지난 뒤 재연결하고 닫은 사본의 결과를 버린다', () => {
		vi.useFakeTimers();
		const h = open();
		h.ready();
		const lost = h.result();
		h.bridge.show({ ...deck, title: '두 번째' }, target);
		const latest = h.result();
		expect(latest.load).toBeGreaterThan(lost.load);
		h.reply(lost);
		vi.advanceTimersByTime(1000);
		h.reply(latest);
		expect(h.states.at(-1)?.error).toContain('응답');
		h.bridge.retry();
		h.ready('1'.repeat(32));
		const next = h.result();
		h.reply(next);
		expect(h.states.at(-1)?.result).toEqual(next);
		h.bridge.dispose();
		expect(h.requests.at(-1)?.type).toBe('preview-close');
		h.connect();
		h.ready('2'.repeat(32));
		const current = h.result();
		h.reply(next);
		expect(h.states.at(-1)?.pending).toBe(true);
		h.reply(current);
		expect(h.states.at(-1)?.result).toEqual(current);
	});

	it('새 배치만 반영하고 끌던 중 배치가 바뀌면 확정한 선택을 다시 보낸다', () => {
		const h = open();
		h.ready();
		h.reply(h.result());
		const resized = { ...h.result(), type: 'preview-layout', layout: { ...layout, batch: 2, ox: -0.5 } };
		h.reply(resized);
		h.reply({ ...resized, layout });
		expect(h.states.at(-1)?.result?.layout).toEqual(resized.layout);
		h.bridge.preview(deck, { segment: 'one', progress: 0.2 });
		h.reply({ ...h.result(), type: 'preview-layout', layout: { ...layout, batch: 3 } });
		expect(h.requests.at(-1)).toMatchObject({ target });
	});

	it('소수점 여백과 잘린 가장자리에서도 좌표 왕복이 원래 논리 좌표를 지킨다', () => {
		let seed = 20261222;
		const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
		for (let i = 0; i < 256; i++) {
			const position = { ...layout, ox: i % 2 ? -0.5 : 66.5, oy: next() - 0.5, s: next() + 0.2 };
			const x = 1280 * next();
			const y = 800 * next();
			const screen = projectPoint(position, x, y);
			const point = logicalPoint(position, screen.x, screen.y);
			expect(point.x, String(seed)).toBeCloseTo(x, 10);
			expect(point.y, String(seed)).toBeCloseTo(y, 10);
		}
		expect(logicalPoint(layout, 66.5, 480)).toEqual({ x: 0, y: 800 });
	});
});

describe('슬라이드 재생', () => {
	const request = { segment: 'one', from: null, until: 'end' } as const;
	/** 첫 그림까지 선 편집기. answer는 지금 청한 재생에 답한다. */
	function playing() {
		const h = open();
		h.ready();
		const watch = { moved: vi.fn(), done: vi.fn(), cut: vi.fn() };
		const answer = (type: 'preview-playing' | 'preview-played', place: PreviewTargetJson, patch = {}) => {
			const sent = h.requests.at(-1);
			if (sent?.type !== 'preview-play') throw new Error('재생 요청이 없다');
			h.reply({ type, generation: id, document: sent.document, seq: sent.seq, load: sent.load, place, ...patch });
		};
		return { ...h, watch, answer };
	}

	it('그리는 중에 누르면 그림이 선 뒤에 시작하고, 지나는 자리와 끝을 알린다', () => {
		const h = playing();
		const count = h.requests.length;
		h.bridge.play(request, h.watch);
		expect(h.requests).toHaveLength(count);
		h.reply(h.result());
		expect(h.requests.slice(count)).toEqual([{ type: 'preview-play', generation: id, document: mark, seq: expect.any(Number), load: expect.any(Number), ...request }]);
		h.answer('preview-playing', { segment: 'one', t: 0.5 });
		h.answer('preview-playing', { segment: 'other', t: 0.6 });
		h.answer('preview-playing', { segment: 'one', t: 0.7 }, { seq: 1 });
		h.answer('preview-played', { segment: 'one', beat: 0 });
		h.answer('preview-playing', { segment: 'one', t: 0.9 });
		expect(h.watch.moved.mock.calls).toEqual([[{ segment: 'one', t: 0.5 }]]);
		expect(h.watch.done.mock.calls).toEqual([[{ segment: 'one', beat: 0 }]]);
		expect(h.watch.cut).not.toHaveBeenCalled();
		// 끝난 그림이 그대로 서 있으므로 덱을 다시 보내지 않고 이어서 그린다
		h.bridge.show(deck, { segment: 'one', beat: 0 });
		expect(h.requests.at(-1)).toMatchObject({ type: 'preview' });
		expect(h.requests.at(-1)).not.toHaveProperty('input');
	});

	it.each<[string, (h: ReturnType<typeof playing>) => void]>([
		['다른 자리', (h) => h.bridge.show(deck, { segment: 'one', progress: 0.3 })],
		['임시 값', (h) => h.bridge.preview(deck, target)],
		['취소', (h) => h.bridge.cancel()],
		['닫기', (h) => h.bridge.dispose()],
		['새 문서', (h) => { h.frame.dispatchEvent(new Event('load')); h.bridge.retry(); }],
		['실패', (h) => h.answer('preview-playing', { segment: 'one', t: 0 }, { type: 'preview-failed', message: '그리지 못했다' })]
	])('%s에 한 번 그치고, 늦게 온 자리는 버린다', (_, stop) => {
		const h = playing();
		h.reply(h.result());
		h.bridge.play(request, h.watch);
		const sent = h.requests.at(-1);
		stop(h);
		expect(h.watch.cut).toHaveBeenCalledOnce();
		h.reply({ ...sent, type: 'preview-playing', place: { segment: 'one', t: 0.5 } });
		h.reply({ ...sent, type: 'preview-played', place: { segment: 'one', beat: 0 } });
		expect(h.watch.moved).not.toHaveBeenCalled();
		expect(h.watch.done).not.toHaveBeenCalled();
	});

	it('프레임이 오는 동안에는 오래 걸려도 끊지 않고, 프레임이 끊기면 답이 없는 것으로 본다', () => {
		vi.useFakeTimers();
		const h = playing();
		h.reply(h.result());
		h.bridge.play(request, h.watch);
		for (let at = 0; at < 4; at++) {
			vi.advanceTimersByTime(900);
			h.answer('preview-playing', { segment: 'one', t: at / 4 });
		}
		expect(h.watch.cut).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1100);
		expect(h.watch.cut).toHaveBeenCalledOnce();
		expect(h.states.at(-1)?.error).toContain('응답하지 않았습니다');
	});
});

it('같은 문서와 덱에 보낸 옮기기만 받고 덱을 바꾸면 늦은 답을 버린다', async () => {
	const h = open();
	h.ready();
	const { document, load } = h.result();
	const pending = h.bridge.migrate(deck, ['one']);
	const seq = h.requests.at(-1)?.seq;
	const answer = { type: 'preview-migrated', document, load, seq, rows: ['옮긴 값'] };
	h.reply({ ...answer, document: '다른 문서', rows: [] });
	h.reply({ ...answer, load: load + 1, rows: [] });
	h.reply(answer);
	expect(await pending).toEqual(answer.rows);
	const late = h.bridge.migrate(deck, ['one']);
	h.bridge.show({ ...deck }, target);
	expect(await late).toBeNull();
});

it.each(['파일 저장', '그리기 실패'])('%s 뒤에는 확정한 덱을 다시 보내고 그리기와 별개로 옮긴다', async (cause) => {
	const h = open();
	h.ready();
	const first = h.result();
	if (cause === '파일 저장') {
		h.reply(first);
		h.bridge.stored();
	} else h.reply({ ...first, type: 'preview-failed', message: '그릴 수 없는 장' });
	const pending = h.bridge.migrate(deck, ['one']);
	const sent = h.requests.at(-2);
	expect(sent).toMatchObject({ type: 'preview', input: { deck }, target });
	if (sent?.type !== 'preview') throw new Error();
	const { document, load, seq } = sent;
	expect(load).not.toBe(first.load);
	expect(h.requests.at(-1)).toMatchObject({ type: 'preview-migrate', document, load, ids: ['one'] });
	h.reply({ ...first, seq, load, type: 'preview-failed', message: '그릴 수 없는 장' });
	h.reply({ type: 'preview-migrated', document, load, seq: h.requests.at(-1)?.seq, rows: ['응답'] });
	expect(await pending).toEqual(['응답']);
});

it('발표에서 제외한 장을 직접 고를 때만 한 장을 보내고 다시 포함 장으로 돌아온다', () => {
	const h = open();
	h.frame.dispatchEvent(new Event('load'));
	h.ready();
	const hidden = { ...deck.segments[0], id: 'hide', notes: '비공개 노트', props: { title: '비공개 글', image: 'media:' + 'a'.repeat(64) } };
	const source: DeckJson = { ...deck, segments: [...deck.segments, { ...hidden, skip: true }] };
	h.bridge.show(source, target);
	expect(h.requests.at(-1)).toMatchObject({ input: { deck } });
	h.bridge.show(source, { segment: 'hide', beat: 0 });
	expect(h.requests.at(-1)).toMatchObject({ input: { deck: { segments: [hidden] } } });
	h.bridge.show(source, target);
	const last = h.requests.at(-1);
	expect(last).toMatchObject({ input: { deck } });
	for (const value of [hidden.notes, hidden.props.title, hidden.props.image]) expect(JSON.stringify(last)).not.toContain(value);
});
