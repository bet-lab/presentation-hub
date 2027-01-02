import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { CHANGED_SOURCE, MISSING_PLACE, openPresent, OUTSIDE_CHANGE, presentPlace, readSavedSource, stopAt, UNCONFIRMED } from './present-link.client.ts';
import type { PreviewTargetJson } from './preview.client.ts';

vi.mock('$app/paths', () => ({
	resolve: (route: string, names: Record<string, string>) => route.replace(/\[(\w+)\]/g, (_, name: string) => names[name] ?? '')
}));

const segment = (id: string, ...stops: number[]): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: stops.map((at) => ({ at })) });
const talk: DeckJson = {
	v: 1, id: 'talk', title: '이야기', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [segment('a'), segment('b', 0.4, 0.8), segment('c')]
};
const generation = { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [] } };
const here = (at: number, base = '/decks/talk', copy = '') =>
	expect.stringMatching(new RegExp(base + '/present' + copy + '#s=[0-9a-f]{32}&at=' + at + '$'));
const copy = 'c'.repeat(64);

/** 저장하지 않은 편집이 있는 덱에서 시작한다. end는 덱을 적은 결과를 준다. */
function setup(target: PreviewTargetJson | null = { segment: 'b', beat: 2 }) {
	const copying = Promise.withResolvers<{ ok: true; copy: string } | { ok: false; message: string }>();
	const view: ReturnType<Parameters<typeof openPresent>[0]['current']> = { deck: talk, generation, target, peek: null, savedTag: null };
	const actions = { current: () => view, presentCopy: vi.fn(() => copying.promise), notify: vi.fn() };
	const replace = vi.fn();
	const location = { href: 'about:blank', pathname: 'blank', search: '', hash: '', replace };
	const history = { replaceState: vi.fn() };
	const tab = { opener: {}, closed: false, document: document.implementation.createHTMLDocument(), location, history, close: vi.fn() };
	const open = vi.fn<(url: string, target: string, features?: string) => typeof tab | null>(() => tab);
	return { view, actions, tab, replace, open, end: copying.resolve };
}

describe('보던 자리의 정지 자리 번호', () => {
	it.each<[string, PreviewTargetJson | null, number]>([
		['첫 구간의 도착', { segment: 'a', beat: 0 }, 0],
		['둘째 구간의 도착', { segment: 'b', beat: 0 }, 1],
		['둘째 구간의 둘째 멈춤점', { segment: 'b', beat: 2 }, 3],
		['그사이 지운 멈춤점', { segment: 'c', beat: 2 }, 4],
		['첫 멈춤점에 닿기 전', { segment: 'b', progress: 0.39 }, 1],
		['첫 멈춤점', { segment: 'b', progress: 0.4 }, 2],
		['두 멈춤점 사이', { segment: 'b', progress: 0.7 }, 2],
		['구간의 끝', { segment: 'b', progress: 1 }, 3],
		['들어오는 전환', { segment: 'c', t: 0.5 }, 4],
		['삭제한 슬라이드', { segment: 'gone', beat: 1 }, 0],
		['빈 덱', null, 0]
	])('%s', (_name, target, at) => {
		expect(stopAt({ deck: talk, generation, target })).toBe(at);
	});
});

describe('편집하던 덱의 발표', () => {
	beforeEach(() => { vi.useFakeTimers(); });
	afterEach(() => { vi.useRealTimers(); });

	it('저장한 덱이면 편집기와 이어지지 않은 새 탭에서 보던 자리나 처음부터 연다. 열 때마다 다른 발표다', async () => {
		const { view, actions, open } = setup();
		view.savedTag = '"tag"';
		await openPresent(actions, 'here', open);
		await openPresent(actions, 'here', open);
		await openPresent(actions, 'start', open);
		expect(open.mock.calls).toEqual([[here(3), '_blank', 'noopener'], [here(3), '_blank', 'noopener'], [here(0), '_blank', 'noopener']]);
		expect(new Set(open.mock.calls.map(([url]) => url.split('&')[0])).size).toBe(3);
		view.workspace = 'paper';
		await openPresent(actions, 'here', open);
		expect(open).toHaveBeenLastCalledWith(here(3, '/w/paper/decks/talk'), '_blank', 'noopener');
		expect(actions.presentCopy).not.toHaveBeenCalled();
	});

	it('저장하지 않은 편집이 있으면 누른 그때 탭을 열고, 저장을 기다리지 않고 그때의 덱과 자리로 발표한다', async () => {
		const { view, actions, tab, open, replace, end } = setup();
		const done = openPresent(actions, 'here', open);
		// 답을 기다린 뒤에 여는 창은 브라우저가 막는다
		expect(open.mock.calls).toEqual([['', '_blank']]);
		expect(tab.opener).toBeNull();
		expect(tab.document.body.textContent).toBe('발표를 여는 중입니다.');
		expect(actions.presentCopy).toHaveBeenCalledOnce();
		expect(replace).not.toHaveBeenCalled();
		view.deck = { ...talk, segments: [segment('new'), ...talk.segments] };
		view.target = { segment: 'a', beat: 0 };
		end({ ok: true, copy });
		await done;
		expect(replace.mock.calls).toEqual([[here(3, undefined, '\\?copy=' + copy)]]);
		expect(tab.close).not.toHaveBeenCalled();
		expect(actions.notify).not.toHaveBeenCalled();
	});

	it.each([undefined, 2.5])('편집본의 원본 첫 자리와 사본을 떼어도 남는 구성·순서·자동 반복(%s초)', async (loop) => {
		const query = loop ? '&loop=' + loop : '';
		const { view, actions, tab, open, replace, end } = setup();
		view.deck = { ...talk, runs: [{ id: 'r', name: '상세', segments: ['c', 'b'] }] };
		end({ ok: true, copy });
		await openPresent(actions, 'start', open, { source: 'working', signal: new AbortController().signal, run: 'r', loop });
		expect(replace).toHaveBeenCalledWith(here(4, undefined, '\\?copy=' + copy + '&run=r' + query));
		Object.assign(tab.location, { href: replace.mock.calls[0][0], pathname: '/decks/talk/present',
			search: '?copy=' + copy + '&run=r' + query + '&order=first', hash: '#s=1&at=3' });
		view.savedTag = '"tag"';
		vi.advanceTimersByTime(5000);
		expect(tab.history.replaceState).toHaveBeenCalledWith(null, '', '/decks/talk/present?run=r' + query + '&order=first#s=1&at=3');
	});

	it('편집이 모두 저장되면 발표 탭의 주소에서 사본을 떼어 새로고침이 저장된 덱을 열게 한다', async () => {
		const { view, actions, tab, open, end } = setup();
		end({ ok: true, copy });
		await openPresent(actions, 'here', open);
		// 저장은 끝났지만 발표 문서가 아직 오지 않았다
		view.savedTag = '"tag"';
		vi.advanceTimersByTime(5000);
		view.savedTag = null;
		Object.assign(tab.location, { href: 'http://hub/decks/talk/present', pathname: '/decks/talk/present', search: '?copy=' + copy, hash: '#s=1&at=4' });
		vi.advanceTimersByTime(60_000);
		expect(tab.history.replaceState).not.toHaveBeenCalled();
		view.savedTag = '"tag"';
		vi.advanceTimersByTime(60_000);
		// 발표하며 넘긴 자리는 그대로 둔다
		expect(tab.history.replaceState.mock.calls).toEqual([[null, '', '/decks/talk/present#s=1&at=4']]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each([
		['탭을 닫았으면', { closed: true }, {}],
		['다른 화면으로 옮겼으면', {}, { href: 'http://hub/decks', pathname: '/decks' }]
	])('%s 주소를 바꾸지 않고 그만 본다', async (_name, state, location) => {
		const { view, actions, tab, open, end } = setup();
		end({ ok: true, copy });
		await openPresent(actions, 'here', open);
		Object.assign(tab, state);
		Object.assign(tab.location, location);
		view.savedTag = '"tag"';
		vi.advanceTimersByTime(1000);
		expect(tab.history.replaceState).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it('덱을 적지 못하면 기다리던 탭을 닫고 까닭을 알린다', async () => {
		const { actions, tab, open, replace, end } = setup();
		end({ ok: false, message: '저장할 덱이 512 KiB를 넘습니다.' });
		await openPresent(actions, 'here', open);
		expect(tab.close).toHaveBeenCalledOnce();
		expect(replace).not.toHaveBeenCalled();
		expect(actions.notify.mock.calls).toEqual([['저장할 덱이 512 KiB를 넘습니다.']]);
	});

	it.each([{ ok: true as const, copy }, { ok: false as const, message: '' }])('기다리던 탭을 사람이 닫았으면 적은 결과($ok)에 따라 더 하는 일이 없다', async (result) => {
		const { actions, tab, open, replace, end } = setup();
		const done = openPresent(actions, 'here', open);
		tab.closed = true;
		end(result);
		await done;
		expect(replace).not.toHaveBeenCalled();
		expect(actions.notify).not.toHaveBeenCalled();
	});

	it('브라우저가 탭을 막으면 덱을 보내지 않고 알린다', async () => {
		const { actions, open } = setup();
		open.mockReturnValue(null);
		await openPresent(actions, 'here', open);
		expect(actions.presentCopy).not.toHaveBeenCalled();
		expect(actions.notify.mock.calls).toEqual([['브라우저가 새 탭을 막아 발표를 열지 못했습니다. 이 주소의 팝업을 허용해 주세요.']]);
	});

	it('지난 판을 보고 있거나 구간이 없으면 열지 않고 까닭을 알린다', async () => {
		const { view, actions, open } = setup();
		view.peek = { deck: talk, now: talk, commit: 'c', at: 0, difference: null, dropped: 0, blocked: null, unregistered: null };
		await openPresent(actions, 'here', open);
		view.peek = null;
		view.deck = { ...talk, segments: [] };
		await openPresent(actions, 'start', open);
		expect(open).not.toHaveBeenCalled();
		expect(actions.notify.mock.calls).toEqual([
			['이력을 보고 있어 발표를 열지 않았습니다. 지금 덱으로 돌아온 뒤 다시 여세요.'], ['슬라이드가 없어 발표를 열지 않았습니다.']
		]);
	});
});

describe('발표 준비에서 확인한 판과 시작 위치', () => {
	const tag = '"' + 'd'.repeat(64) + '"';
	const source = { deck: talk, tag };
	const file = (deck = talk, etag = tag) => Response.json(deck, { headers: { etag, 'x-deck-writable': '0' } });
	const head = (current = tag) => new Response(null, { headers: { 'x-presenter-tag': current } });
	const signal = new AbortController().signal;
	const choice = (request: typeof fetch) => ({ source, request, signal });

	it('자동 확인 중 다른 곳에서 다시 저장한 판은 모두 제외했어도 자동으로 채택하지 않는다', async () => {
		const { view } = setup();
		const other = '"' + 'a'.repeat(64) + '"';
		const hidden = { ...talk, segments: talk.segments.map((row) => ({ ...row, skip: true as const })) };
		for (const deck of [talk, hidden]) {
			const request = vi.fn(async () => file(deck, other));
			expect(await readSavedSource(view, signal, request, tag)).toBe(CHANGED_SOURCE);
			expect(request).toHaveBeenCalledOnce();
		}
	});

	it('읽기 전용인 실험도 같은 요청의 판과 원문을 읽어 그 자리에서 발표한다', async () => {
		const { view, actions, open, replace, tab } = setup();
		view.workspace = 'paper';
		view.savedTag = tag;
		const request = vi.fn<typeof fetch>(async (_url, options) => options?.method === 'HEAD' ? head() : file());
		const checked = await readSavedSource(view, signal, request);
		expect(checked).toMatchObject({ tag, deck: { title: talk.title }, workspace: 'paper' });
		if (typeof checked === 'string') throw new Error(checked);
		expect(await openPresent(actions, 'here', open, { source: checked, request, signal })).toBe(true);
		expect(request.mock.calls.map(([url, options]) => [url, options?.method ?? 'GET'])).toEqual([
			['/api/w/paper/decks/talk', 'GET'],
			['/w/paper/decks/talk/presenter?source=saved', 'HEAD'],
			['/w/paper/decks/talk/presenter?source=saved', 'HEAD']
		]);
		for (const [, options] of request.mock.calls) {
			expect(options).toMatchObject({ cache: 'no-store', redirect: 'error' });
		}
		expect(tab.opener).toBeNull();
		expect(replace).toHaveBeenCalledWith(here(3, '/w/paper/decks/talk', '\\?saved=' + tag.slice(1, -1)));
		expect(actions.presentCopy).not.toHaveBeenCalled();
	});

	it.each([undefined, 'paper'])('준비 단계부터 저장본과 발표 파일이 다른 까닭을 알린다 (%s)', async (workspace) => {
		const { view } = setup();
		view.workspace = workspace;
		const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 409 })).mockResolvedValueOnce(file());
		expect(await readSavedSource(view, signal, request)).toBe(OUTSIDE_CHANGE);
		expect(request).toHaveBeenCalledTimes(2);
	});

	it('잘못된 덱, 잘못된 태그와 빈 덱은 발표 파일을 조회하기 전에 거절한다', async () => {
		const { view } = setup();
		for (const answer of [file({ ...talk, id: 'other' }), file(talk, 'weak'), file({ ...talk, segments: [] })]) {
			const request = vi.fn(async () => answer);
			expect(typeof await readSavedSource(view, signal, request)).toBe('string');
			expect(request).toHaveBeenCalledOnce();
		}
	});

	it('앞 슬라이드의 추가·삭제·재배치와 새 멈춤점이 발표할 저장본의 자리를 바꾸지 않는다', async () => {
		const { view, actions, open, replace } = setup({ segment: 'b', beat: 3 });
		view.deck = { ...talk, title: '편집 중', segments: [segment('new'), segment('c'), segment('b', 0.2, 0.4, 0.8)] };
		expect(presentPlace(view)).toEqual({ slide: 3, slides: 3, scene: 4, scenes: 4, at: 5 });
		expect(presentPlace(view, talk)).toEqual({ slide: 2, slides: 3, scene: 3, scenes: 3, at: 3 });
		await openPresent(actions, 'here', open, choice(async () => head()));
		expect(replace).toHaveBeenCalledWith(here(3, undefined, '\\?saved=' + tag.slice(1, -1)));
		expect(actions.presentCopy).not.toHaveBeenCalled();
	});

	it.each([{ segment: 'new', beat: 0 }, { segment: 'b', beat: 1 }])('새 구간이나 새 멈춤점이 없으면 임의로 처음부터 시작하지 않는다 (%j)', async (target) => {
		const { view, actions, open, replace } = setup(target);
		view.deck = { ...talk, segments: [segment('new'), segment('b', 0.2, 0.4, 0.8)] };
		const request = vi.fn(async () => head());
		await openPresent(actions, 'here', open, choice(request));
		expect(open).not.toHaveBeenCalled();
		expect(request).not.toHaveBeenCalled();
		expect(actions.notify).toHaveBeenCalledWith(MISSING_PLACE);
		await openPresent(actions, 'start', open, choice(request));
		expect(replace).toHaveBeenCalledWith(here(0, undefined, '\\?saved=' + tag.slice(1, -1)));
		expect(actions.presentCopy).not.toHaveBeenCalled();
	});

	it('편집 중 마지막 장을 지웠어도 저장본은 처음부터 열 수 있다', async () => {
		const { view, actions, open, replace } = setup(null);
		view.deck = { ...talk, segments: [] };
		await openPresent(actions, 'here', open, choice(async () => head()));
		expect(open).not.toHaveBeenCalled();
		await openPresent(actions, 'start', open, choice(async () => head()));
		expect(replace).toHaveBeenCalledWith(here(0, undefined, '\\?saved=' + tag.slice(1, -1)));
	});

	it('빈 저장본, 다른 덱, 다른 작업 공간을 편집본으로 대신하지 않는다', async () => {
		const { actions, open } = setup();
		for (const candidate of [{ ...talk, segments: [] }, { ...talk, id: 'other' }]) {
			await openPresent(actions, 'start', open, { signal, source: { deck: candidate, tag } });
		}
		await openPresent(actions, 'start', open, { signal, source: { ...source, workspace: 'other' } });
		expect(open).not.toHaveBeenCalled();
		expect(actions.presentCopy).not.toHaveBeenCalled();
	});

	it.each([
		['다른 저장', async () => head('"' + 'e'.repeat(64) + '"'), '저장본이 바뀌었습니다. 내용을 다시 확인하세요.'],
		['파일 변경', async () => new Response(null, { status: 409 }), OUTSIDE_CHANGE],
		['읽기 실패', async () => new Response(null, { status: 503 }), UNCONFIRMED],
		['연결 끊김', async () => { throw new Error('offline'); }, UNCONFIRMED],
		['잘못된 태그', async () => head('weak'), UNCONFIRMED],
		['태그 없음', async () => new Response(null), UNCONFIRMED]
	] as const)('%s 때 방금 연 탭만 닫고 편집본을 보내지 않는다', async (_why, request, warning) => {
		const { actions, open, tab, replace } = setup();
		await openPresent(actions, 'start', open, choice(request));
		expect(actions.notify).toHaveBeenCalledWith(warning);
		expect(actions.presentCopy).not.toHaveBeenCalled();
		expect(tab.close).toHaveBeenCalledOnce();
		expect(replace).not.toHaveBeenCalled();
	});

	it('준비창을 닫으면 확인을 끝내고 늦은 응답으로 열지 않는다', async () => {
		const { actions, open, tab, replace } = setup();
		const result = Promise.withResolvers<Response>();
		const controller = new AbortController();
		const pending = openPresent(actions, 'start', open, { source, signal: controller.signal, request: () => result.promise });
		controller.abort();
		expect(tab.close).toHaveBeenCalledOnce();
		result.resolve(head());
		await pending;
		expect(replace).not.toHaveBeenCalled();
		expect(actions.notify).not.toHaveBeenCalled();
	});

	it('편집본을 명시하면 저장을 기다리지 않고 사본을 쓰며, 그새 저장된 경우 임의로 다른 경로를 열지 않는다', async () => {
		const { view, actions, open, replace, tab, end } = setup();
		const request = vi.fn(async () => file());
		end({ ok: true, copy });
		await openPresent(actions, 'here', open, { source: 'working', request, signal });
		expect(replace).toHaveBeenCalledWith(here(3, undefined, '\\?copy=' + copy));
		expect(actions.presentCopy).toHaveBeenCalledOnce();
		expect(request).not.toHaveBeenCalled();
		tab.closed = true;
		view.savedTag = tag;
		await openPresent(actions, 'start', open, { source: 'working', request, signal });
		expect(open).toHaveBeenCalledOnce();
		expect(actions.notify).toHaveBeenCalledWith('편집본이 저장됐습니다. 저장본을 다시 확인하세요.');
	});
});

it.each([
	['a', 'a', 0, 1], ['b', 'b', 1, 2], ['b', 'c', 1, 2], ['ab', 'a', 0, 1], ['bc', 'c', 0, 1], ['abc', 'c', null, null]
])('제외한 구간 %s, 보고 있던 구간 %s에서 시작하는 발표 자리', (ids, target, at, slide) => {
	const { view } = setup({ segment: String(target), beat: 0 });
	const deck = structuredClone(talk);
	for (const row of deck.segments) if (String(ids).includes(row.id)) row.skip = true;
	const place = presentPlace(view, deck);
	if (at === null) expect(place).toBeNull();
	else expect(place).toMatchObject({ at, slide, slides: 3 - String(ids).length, scene: 1 });
});

it('편집기에서 여는 주소도 제외된 구간의 멈춤점을 원본대로 센다', async () => {
	const { view, actions, open } = setup({ segment: 'c', beat: 0 });
	view.savedTag = '"tag"';
	view.deck = structuredClone(talk);
	view.deck.segments[1].skip = true;
	await openPresent(actions, 'here', open);
	expect(open).toHaveBeenCalledWith(here(4), '_blank', 'noopener');
});

it('구성에서 현재 장면을 원본 id와 진행도로 찾고 구성 밖의 장은 대신 열지 않는다', () => {
	const deck = { ...talk, runs: [{ id: 'r', name: '상세', segments: ['c', 'b'] }] };
	const view = { generation, deck, target: { segment: 'b', beat: 2 } };
	expect(presentPlace(view, deck, 'r')).toMatchObject({ slide: 2, slides: 2, at: 3, scene: 3 });
	expect(presentPlace({ ...view, target: { segment: 'a', beat: 0 } }, deck, 'r')).toBeNull();
});

it('주소 한도를 넘는 구성은 탭을 열거나 사본을 만들기 전에 알린다', async () => {
	const { view, actions, open } = setup();
	const segments = Array.from({ length: 40 }, (_, n) => segment('s'.repeat(210) + n));
	view.deck = { ...talk, segments, runs: [{ id: 'long', name: '상세', segments: segments.map(row => row.id) }] };
	await openPresent(actions, 'start', open, { source: 'working', signal: new AbortController().signal, run: 'long' });
	expect(actions.notify).toHaveBeenCalledWith(expect.stringContaining('34장까지'));
	expect(open).not.toHaveBeenCalled();
	expect(actions.presentCopy).not.toHaveBeenCalled();
});
