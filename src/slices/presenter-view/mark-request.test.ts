import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readBakedPresenter, readPresenterBoot } from './boot.wire.ts';
import { markRequests, type RequestMemo } from './mark-request.client.ts';
import { markScope } from './marks.client.ts';
import { noteStore } from './notes-store.client.ts';

const home = window.location.href;
const input = 'a'.repeat(64);
const comparison = 'b'.repeat(64);
const generation = '0123456789abcdef';
const screen = '1'.repeat(64);
const tag = '"' + 'c'.repeat(64) + '"';
const etag = '"' + 'd'.repeat(64) + '"';
const id = '9cb8e38c-af72-48f9-8b24-062821914c20';
const at = '2026-12-29T03:00:00.123Z';
const session = 'e'.repeat(32);
const pin = { n: 1, region: { x: 1.5, y: 10, w: 300, h: 20.5 } };
const objectPin = { ...pin, object: { name: '제목', from: '/title', data: { text: '작은 규칙' } } };
const requestPictures = { 'board-rules': '3'.repeat(64), 'board-life': '4'.repeat(64) };
// 예제 demo에서 첫 구간과 도착 진행도가 0.6인 구간을 추렸다.
const segments = [
	{ id: 'board-rules', beats: [{ at: 0.2 }, { at: 0.4 }, { at: 0.6 }], range: [0, 0.6] },
	{ id: 'board-life', beats: [{ at: 0.8 }, { at: 1 }], range: [0.6, 1] }
];
const file = { v: 1, id: 'demo', segments };
const stops = segments.flatMap((s, segment) => [0, ...s.beats].map((_, beat) => ({ segment, beat, notes: null, beatNotes: null })));
const content = { title: '작은 규칙이 만드는 무늬', canvas: { w: 1280, h: 720 }, stops };
const mark: RequestMemo = {
	id: '1'.repeat(32), deck: 'demo', workspace: null, revision: input, baked: false, memo: '① 도착을 늦춰 주세요',
	target: { at: 2, segment: 0, beat: 2, segmentId: 'board-rules', progress: 0.4 }
};
const response = { id, at, text: mark.memo, status: 'open', target: { segment: 'board-rules', beat: 0.4 } };
const saved = (value: unknown = response, status = 201) => Response.json(value, { status, headers: { etag } });
const original = (value: unknown = file, source = tag, writable = '1') =>
	Response.json(value, { headers: { etag: source, 'x-deck-writable': writable } });
const list = (revision = input) => Response.json({ revision: '1', decks: [{ id: 'demo', bake: { input: revision } }] });
const scope = '/decks/demo';
const collection = '/api/requests';
const individual = collection + '/decks/demo/' + id;
const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
const posts = () => fetch.mock.calls.filter(([, options]) => options.method === 'POST');

function boot(base = scope, card = base + '/card' + (base === scope ? '?input=' + input : ''), extra: object = {}) {
	window.history.replaceState(null, '', base + '/presenter#presenter&s=' + session);
	const deck = readPresenterBoot(JSON.stringify({
		...content, mode: 'presenter', tag, frame: card, pictures: base + '/thumbnails/{at}?comparison=' + comparison + '&generation=' + generation,
		...extra
	}), window.location.href);
	if (!(deck instanceof PresenterDeck)) throw new Error('발표 문서를 열지 못했다');
	return deck;
}

const anchored = stops.map((stop) => {
	const segment = segments[stop.segment];
	return { ...stop, anchor: { id: segment.id, progress: stop.beat ? segment.beats[stop.beat - 1].at : segment.range[0] } };
});

function signed(workspace: string | null, reviewTag = (): string | undefined => tag) {
	const base = (workspace ? '/w/' + workspace : '') + scope;
	const deck = boot(base, undefined, { screen, stops: anchored, requestPictures });
	const opened = markScope(deck);
	const client = markRequests(window, deck, { reviewTag, reviewInput: (value) => value === input });
	if (!opened || !client) throw new Error('서명이 있는 덱을 열지 못했다.');
	const head = (source = tag, picture = comparison, live = input, signature = screen) => new Response(null, { headers: {
		'x-presenter-tag': source, 'x-presenter-screen': signature, 'x-presenter-comparison': picture,
		...(!workspace && { 'x-presenter-input': live })
	} });
	const checked = (hash = workspace ? comparison : input) => workspace
		? Response.json({ generation, input: hash, stops: stops.length }) : list(hash);
	return { base, deck, item: { ...mark, ...opened }, client, head, checked };
}

function start(deck = boot()) {
	const client = markRequests(window, deck);
	if (!client) throw new Error('전송 모듈을 열지 못했다');
	return client;
}

beforeEach(() => {
	// 두 창의 모듈이 같은 브라우저 잠금과 저장소를 쓴다.
	const turns = new Map<string, Promise<unknown>>();
	const request = (name: string, run: () => Promise<unknown>) => {
		const next = (turns.get(name) ?? Promise.resolve()).then(run);
		turns.set(name, next.catch(() => undefined));
		return next;
	};
	vi.stubGlobal('navigator', { locks: { request } });
	vi.stubGlobal('fetch', fetch.mockReset().mockRejectedValue(new Error('예상 밖의 조회')));
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	window.localStorage.clear();
	window.history.replaceState(null, '', home);
});

describe('선택과 판', () => {
	it.each([null, 'draft'])('%s에서 그림이 그대로여도 화면 서명이 바뀌면 조회와 전송에 판 변경을 알린다', async (workspace) => {
		const { item, client, head } = signed(workspace);
		const changed = () => fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(head(tag, comparison, input, '2'.repeat(64)));
		changed();
		expect(await client.checkPicture(item)).toBe('changed');
		changed();
		expect(await client.current(item)).toBe(false);
		changed();
		expect(await client.editor(item)).toBeNull();
		for (const choice of [[], [pin], [objectPin]]) {
			changed();
			expect(await client.send(item, choice)).toEqual({ state: 'changed' });
		}
		expect(client.local(item)).toBe('unsent');
		expect(posts()).toHaveLength(0);
	});

	it('원문 태그가 바뀌면 노트만 달라진 경우와 화면까지 달라진 경우를 구별한다', async () => {
		const { item, client, head } = signed('draft');
		for (const signature of [screen, '2'.repeat(64)]) {
			for (const reply of [original(file, etag), new Response(null, { status: 412 })]) {
				fetch.mockResolvedValueOnce(reply).mockResolvedValueOnce(head(etag, comparison, input, signature));
				expect(await client.checkPicture(item)).toBe(signature === screen ? false : 'changed');
			}
		}
		expect(posts()).toHaveLength(0);
	});

	it('조회 실패와 잘못된 서명은 판이 바뀌었다는 근거가 아니다', async () => {
		const { item, client, head } = signed('draft');
		for (const reply of [new Response(null, { status: 503 }), head(tag, comparison, input, 'broken')]) {
			fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(reply);
			expect(await client.checkPicture(item)).toBe(false);
		}
		expect(await client.checkPicture(item)).toBe(false);
		expect(posts()).toHaveLength(0);
	});

	it('화면 확인과 멈춤점 조회 사이에 실험의 판이 달라지면 전송하지 않는다', async () => {
		const { item, client, head } = signed('draft');
		for (const signature of [screen, '2'.repeat(64)]) {
			fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(head())
				.mockResolvedValueOnce(new Response(null, { status: 409 })).mockResolvedValueOnce(head(tag, comparison, input, signature));
			expect(await client.send(item, [pin])).toEqual({ state: signature === screen ? 'stale' : 'changed' });
		}
		expect(posts()).toHaveLength(0);
	});

	it.each([null, 'draft'])('%s의 표시를 보낼 때만 선택한 멈춤점의 구간 그림을 대조하고 영수증에는 남기지 않는다', async (workspace) => {
		const { item, client, head, checked } = signed(workspace);
		const marks = [workspace ? objectPin : pin];
		const target = { ...response.target, marks };
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(head()).mockResolvedValueOnce(checked())
			.mockResolvedValueOnce(saved({ ...response, target }));
		expect(await client.send(item, marks)).toEqual({ state: 'sent', id, status: 'open', reply: null });
		expect(JSON.parse(String(posts()[0][1].body))).toEqual({
			deck: 'demo', target, text: item.memo, picture: requestPictures['board-rules']
		});
		expect(localStorage.getItem(localStorage.key(0) ?? '')).toBe(id);
		expect(JSON.stringify(localStorage)).not.toContain(requestPictures['board-rules']);
	});

	it('그림을 모르는 이전 문서에서 객체 요청을 보내지 않고 전송 기록도 만들지 않는다', async () => {
		const client = start();
		expect(await client.send(mark, [objectPin])).toEqual({ state: 'stale' });
		expect(fetch).not.toHaveBeenCalled();
		expect(client.local(mark)).toBe('unsent');
	});

	it('선택한 구간의 그림이 빠지면 다른 구간의 값을 쓰거나 그림 확인을 생략하지 않는다', async () => {
		const deck = boot(scope, undefined, {
			screen, stops: anchored, requestPictures: { 'board-life': requestPictures['board-life'] }
		});
		const item = { ...mark, ...markScope(deck) };
		const client = start(deck);
		for (const chosen of [pin, objectPin]) expect(await client.send(item, [chosen])).toEqual({ state: 'stale' });
		expect(fetch).not.toHaveBeenCalled();
		expect(client.local(item)).toBe('unsent');
	});

	async function saveNote() {
		const { deck, item, head } = signed(null);
		const next = '7'.repeat(64);
		const picture = '8'.repeat(64);
		const version = () => head(etag, picture, next);
		const writer = noteStore(window, deck);
		if (!writer) throw new Error('원본 노트를 열지 못했다.');
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(original())
			.mockResolvedValueOnce(new Response(null, { status: 204, headers: { etag } })).mockResolvedValueOnce(version());
		const ready = Promise.withResolvers<void>();
		const stop = writer.start(() => ready.resolve());
		await ready.promise;
		expect(await writer.save(deck.stops[0], { notes: '저장한 글' })).toBeNull();
		const written: unknown = JSON.parse(String(fetch.mock.calls[2][1].body));
		expect(written).toEqual({ ...file, segments: [{ ...segments[0], notes: '저장한 글' }, segments[1]] });
		return { deck, item, head, writer, stop, written, next, picture, version };
	}

	it('원래 노트로 되돌린 직후에도 목록에 남은 중간 판을 알아보고 다시 대조한다', async () => {
		const { deck, item, head, writer, stop, written, next } = await saveNote();
		fetch.mockResolvedValueOnce(original(written, etag))
			.mockResolvedValueOnce(new Response(null, { status: 204, headers: { etag: tag } }))
			.mockResolvedValueOnce(head());
		expect(await writer.save(deck.stops[0], { notes: '' })).toBeNull();
		expect(JSON.parse(String(fetch.mock.calls[5][1].body))).toEqual(file);
		stop();
		const client = markRequests(window, deck, writer);
		fetch.mockClear().mockResolvedValueOnce(original()).mockResolvedValueOnce(head())
			.mockResolvedValueOnce(Response.json({ revision: '3', decks: [{ id: 'demo', tag, bake: { state: 'checking', input: next } }] }))
			.mockResolvedValueOnce(head()).mockResolvedValueOnce(saved());
		expect(await client?.send(item)).toMatchObject({ state: 'sent', id });
		expect(fetch.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['GET', 'HEAD', 'GET', 'HEAD', 'POST']);
	});

	it('노트를 직접 저장한 세션을 다시 열면 확인한 앞 판만 목록 지연으로 인정하고 새 판을 재확인한다', async () => {
		const { item, head, stop, written, next, picture, version } = await saveNote();
		stop();
		const reopen = (token = session) => {
			const opened = boot(scope, scope + '/card?input=' + next, {
				tag: etag, screen, pictures: scope + '/thumbnails/{at}?comparison=' + picture + '&generation=' + generation,
				stops: anchored.map((stop) => stop.segment ? stop : { ...stop, notes: '저장한 글' })
			});
			window.history.replaceState(null, '', '#presenter&s=' + token);
			const client = markRequests(window, opened, noteStore(window, opened));
			if (!client) throw new Error('발표자 보기를 다시 열지 못했다.');
			return client;
		};
		const check = (old = input) => fetch.mockClear().mockResolvedValueOnce(original(written, etag)).mockResolvedValueOnce(version())
			.mockResolvedValueOnce(Response.json({ revision: '2', decks: [{ id: 'demo', tag: etag, bake: { state: 'checking', input: old } }] }));
		check();
		expect(await reopen('0'.repeat(32)).send(item)).toEqual({ state: 'stale' });
		expect(fetch).toHaveBeenCalledTimes(3);
		const client = reopen();
		check('9'.repeat(64));
		expect(await client.send(item)).toEqual({ state: 'stale' });
		expect(fetch).toHaveBeenCalledTimes(3);
		check().mockResolvedValueOnce(head(tag, picture, next));
		expect(await client.send(item)).toEqual({ state: 'stale' });
		expect(fetch).toHaveBeenCalledTimes(4);
		check().mockImplementationOnce(async () => {
			window.history.replaceState(null, '', '#presenter&s=' + '0'.repeat(32));
			return version();
		});
		expect(await client.send(item)).toEqual({ state: 'stale' });
		expect(posts()).toHaveLength(0);
		check().mockResolvedValueOnce(version()).mockResolvedValueOnce(saved());
		expect(await reopen().send(item)).toMatchObject({ state: 'sent', id });
		expect(fetch.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['GET', 'HEAD', 'GET', 'HEAD', 'POST']);
	});

	it('직접 저장한 원문에 목록의 이전 굽기 입력만 남으면 발표자 문서에서 새 판을 다시 대조한다', async () => {
		const next = '7'.repeat(64);
		const picture = '8'.repeat(64);
		const { item, client, head } = signed(null, () => etag);
		const reading = (changes: object = {}) => Response.json({
			revision: '1', decks: [{ id: 'demo', tag: etag, bake: { state: 'checking', input }, ...changes }]
		});
		const check = (list: Response) => fetch.mockResolvedValueOnce(original(file, etag))
			.mockResolvedValueOnce(head(etag, picture, next)).mockResolvedValueOnce(list);
		for (const changed of [
			{ tag }, { notes: { tag: etag, screen, comparison: picture } }, { notes: null },
			{ bake: { state: 'ready', input } }, { bake: { state: 'checking', input: '9'.repeat(64) } }
		]) {
			check(reading(changed));
			expect(await client.send(item)).toEqual({ state: 'stale' });
		}
		for (const changed of [
			head(tag, picture, next), head(etag, comparison, next), head(etag, picture, input)
		]) {
			check(reading()).mockResolvedValueOnce(changed);
			expect(await client.send(item)).toEqual({ state: 'stale' });
		}
		check(reading()).mockResolvedValueOnce(head(etag, picture, next, '2'.repeat(64)));
		expect(await client.send(item)).toEqual({ state: 'changed' });
		expect(posts()).toHaveLength(0);
		check(reading()).mockResolvedValueOnce(head(etag, picture, next));
		expect(await client.editor(item)).toBe(scope + '/edit?segment=board-rules&beat=2');
		check(reading()).mockResolvedValueOnce(head(etag, picture, next)).mockResolvedValueOnce(saved());
		expect(await client.send(item)).toMatchObject({ state: 'sent', id });
		expect(posts()).toHaveLength(1);
		expect(fetch.mock.calls.slice(-5).map(([url, init]) => [url, init.method])).toEqual([
			['/api' + scope, undefined], [scope + '/presenter', 'HEAD'], ['/decks.json', undefined],
			[scope + '/presenter', 'HEAD'], [collection, 'POST']
		]);
	});

	it('파일 편집 실험은 연 원문 태그로 사본을 읽고 그 구간과 화면, 세대가 일치할 때만 보낸다', async () => {
		const { item, client, head, checked } = signed('draft');
		const disk = (data: object = file) => Response.json(data, { headers: {
			etag: tag, 'x-deck-writable': '0', 'x-deck-owner': 'files'
		} });
		for (const changed of [new Response(null, { status: 412 }), disk({ ...file, segments: [] })]) {
			fetch.mockResolvedValueOnce(changed);
			expect(await client.send(item)).toEqual({ state: 'stale' });
		}
		fetch.mockResolvedValueOnce(disk()).mockResolvedValueOnce(head(etag));
		expect(await client.send(item)).toEqual({ state: 'stale' });
		fetch.mockResolvedValueOnce(disk()).mockResolvedValueOnce(head()).mockResolvedValueOnce(Response.json({
			generation: 'next', input: comparison, stops: stops.length
		}));
		expect(await client.send(item)).toEqual({ state: 'stale' });
		fetch.mockResolvedValueOnce(disk()).mockResolvedValueOnce(head()).mockResolvedValueOnce(checked());
		expect(await client.current(item)).toBe(true);
		fetch.mockResolvedValueOnce(disk()).mockResolvedValueOnce(head()).mockResolvedValueOnce(checked()).mockResolvedValueOnce(saved());
		expect((await client.send(item)).state).toBe('sent');
		expect(posts()).toHaveLength(1);
		expect(JSON.parse(String(posts()[0][1].body))).toEqual({ deck: item.deck, target: response.target, text: item.memo });
		for (const [url, init] of fetch.mock.calls) {
			expect(new Headers(init.headers).get('x-presenter-tag')).toBe(url === '/api/w/draft' + scope ? tag : null);
		}
	});

	it('파일 편집 실험의 새 탭은 원문이 커밋될 때만 연다. 저장 대기와 판 확인 실패를 구별한다', async () => {
		const { base, item, client, head, checked } = signed('draft');
		const headers = { etag: tag, 'x-deck-writable': '0', 'x-deck-owner': 'files' };
		const before = () => fetch.mockResolvedValueOnce(Response.json(file, { headers })).mockResolvedValueOnce(head());
		const edit = (saved: Response) => {
			before().mockResolvedValueOnce(checked()).mockResolvedValueOnce(saved);
			return client.editor(item);
		};
		before().mockResolvedValueOnce(checked('old'));
		expect(await client.editor(item)).toBeNull();
		expect(fetch).toHaveBeenCalledTimes(3);
		for (const waiting of [
			new Response(null, { headers: { ...headers, etag } }),
			new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } })
		]) expect(await edit(waiting)).toEqual({ state: 'uncommitted' });
		for (const failed of [
			new Response(null, { status: 404 }), new Response(null, { status: 503 }),
			new Response(null, { headers: { ...headers, etag: 'broken' } }),
			new Response(null, { headers: { ...headers, 'x-deck-held': 'live' } }),
			new Response(null, { headers: { ...headers, 'x-deck-owner': 'hub' } })
		]) expect(await edit(failed)).toBeNull();
		expect(await edit(new Response(null, { headers }))).toBe(base + '/edit?segment=board-rules&beat=2');
		const [url, init] = fetch.mock.calls.at(-1) ?? [];
		expect(url).toBe('/api' + base);
		expect(init).toMatchObject({ method: 'HEAD', cache: 'no-store', mode: 'same-origin' });
		expect(init?.headers).toBeUndefined();
		expect(posts()).toHaveLength(0);
	});

	it.each([null, 'draft'])('직접 노트를 저장한 뒤 %s 원문의 태그와 같은 화면의 새 입력 판을 대조한 다음 편집하고 요청한다', async (workspace) => {
		const next = '7'.repeat(64);
		const picture = '8'.repeat(64);
		const { base, item, client, head, checked } = signed(workspace, () => etag);
		const current = () => fetch.mockResolvedValueOnce(original(file, etag)).mockResolvedValueOnce(head(etag, picture, next))
			.mockResolvedValueOnce(checked(workspace ? picture : next));
		current();
		expect(await client.editor(item)).toBe(base + '/edit?segment=board-rules&beat=2');
		current().mockResolvedValueOnce(saved());
		expect(await client.send(item)).toMatchObject({ state: 'sent', id });
		if (workspace) expect(fetch.mock.calls[2][0]).toBe(base + '/stops?comparison=' + picture + '&generation=' + generation);
		expect(posts()).toHaveLength(1);
	});

	it.each([null, 'draft'])('노트 저장 뒤 %s 원문·화면·입력 판 불일치나 다른 저장이 겹치면 요청하지 않는다', async (workspace) => {
		const reviewTag = vi.fn((): string | undefined => etag);
		const { item, client, head, checked } = signed(workspace, reviewTag);
		const stale = async () => expect(await client.send(item)).toEqual({ state: 'stale' });
		fetch.mockResolvedValueOnce(original());
		await stale();
		fetch.mockResolvedValueOnce(original(file, etag)).mockResolvedValueOnce(head(tag));
		await stale();
		fetch.mockResolvedValueOnce(original(file, etag)).mockResolvedValueOnce(head(etag, comparison, input, '2'.repeat(64)));
		expect(await client.send(item)).toEqual({ state: 'changed' });
		fetch.mockResolvedValueOnce(original(file, etag)).mockResolvedValueOnce(head(etag)).mockResolvedValueOnce(checked('old'));
		await stale();
		fetch.mockResolvedValueOnce(original(file, etag)).mockResolvedValueOnce(head(etag)).mockResolvedValueOnce(checked());
		reviewTag.mockReturnValueOnce(etag).mockReturnValueOnce(undefined);
		await stale();
		expect(posts()).toHaveLength(0);
	});

	it.each([null, 'draft'])('읽기 전용인 %s 덱에서는 편집 주체가 파일로 확인되고 잠기지 않은 실험에만 요청한다', async (workspace) => {
		const { item, client, head, checked } = signed(workspace);
		const read = (owner?: string, held?: string) => Response.json(file, { headers: {
			etag: tag, 'x-deck-writable': '0', ...(owner && { 'x-deck-owner': owner }), ...(held && { 'x-deck-held': held })
		} });
		for (const deck of [read(), read('hub'), read('files', 'live'), read('files', 'experiment')]) {
			fetch.mockResolvedValueOnce(deck);
			expect(await client.send(item)).toEqual({ state: 'stale' });
		}
		fetch.mockResolvedValueOnce(read('files')).mockResolvedValueOnce(head()).mockResolvedValueOnce(checked()).mockResolvedValueOnce(saved());
		expect((await client.send(item)).state).toBe(workspace ? 'sent' : 'stale');
		expect(posts().map(([url]) => url)).toEqual(workspace ? ['/api/w/draft/requests'] : []);
	});

	it('선택 전에는 조회하지 않는다. 선택하면 그 표시의 본문과 대상, 논리 좌표만 보낸다', async () => {
		const client = start();
		const item = { ...mark, run: '비공개 회차', elapsedMs: 1, from: mark.target };
		expect(client.local(item)).toBe('unsent');
		expect(await client.check(item)).toEqual({ state: 'unsent' });
		expect(fetch).not.toHaveBeenCalled();
		const marks = [pin, { ...pin, n: 20 }];
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list())
			.mockResolvedValueOnce(saved({ ...response, target: { ...response.target, marks } }));
		expect(await client.send(item, marks)).toEqual({ state: 'sent', id, status: 'open', reply: null });
		expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/decks/demo', '/decks.json', collection]);
		expect(posts()[0][1]).toMatchObject({
			redirect: 'error', mode: 'same-origin', headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ deck: 'demo', target: { ...response.target, marks }, text: item.memo })
		});
		expect(client.local(item)).toBe('sent');
		expect(localStorage.length).toBe(1);
		expect(JSON.stringify(localStorage)).not.toContain(session);
		expect(JSON.stringify(localStorage)).not.toContain(mark.memo);
		expect(localStorage.getItem(localStorage.key(0) ?? '')).toBe(id);
	});

	it('작업 공간에서 비교 입력과 세대를 다시 확인한다. 나눈 구간의 도착이면 beat를 빼고 같은 공간에서만 읽는다', async () => {
		const client = start(boot('/w/team-1' + scope));
		const target = { at: 4, segment: 1, beat: 0, segmentId: 'board-life', progress: 0.6 };
		const item = { ...mark, target, workspace: 'team-1', revision: comparison + '/' + generation };
		const value = { ...response, target: { segment: 'board-life' } };
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(Response.json({ generation, input: comparison, stops: stops.length }))
			.mockResolvedValueOnce(saved(value)).mockResolvedValueOnce(saved({ ...value, status: 'doing' }, 200));
		expect(await client.send(item)).toMatchObject({ state: 'sent', id });
		expect(await client.check(item)).toEqual({ state: 'sent', id, status: 'doing', reply: null });
		expect(posts()[0][1].body).toBe(JSON.stringify({ deck: 'demo', target: value.target, text: item.memo }));
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			'/api/w/team-1/decks/demo', '/w/team-1/decks/demo/stops?comparison=' + comparison + '&generation=' + generation,
			'/api/w/team-1/requests', '/api/w/team-1/requests/decks/demo/' + id
		]);
		expect(start().local(mark)).toBe('unsent');
	});

	it('구운 덱, 사본, 다른 덱의 카드, 하위 창과 다른 출처에서는 열지 않는다', () => {
		const baked = readBakedPresenter(content, home);
		if (!(baked instanceof PresenterDeck)) throw new Error('구운 덱을 읽어야 한다');
		expect(markRequests(window, baked)).toBeUndefined();
		expect(markRequests(window, boot(scope, scope + '/card?input=' + input + '&copy=x'))).toBeUndefined();
		expect(markRequests(window, boot(scope, '/decks/another/card?input=' + input))).toBeUndefined();
		const deck = boot();
		const frame = document.createElement('iframe');
		document.body.append(frame);
		if (frame.contentWindow) expect(markRequests(frame.contentWindow, deck)).toBeUndefined();
		frame.remove();
		vi.spyOn(deck.frame, 'href', 'get').mockReturnValue('https://elsewhere.test/decks/demo/card?input=' + input);
		expect(markRequests(window, deck)).toBeUndefined();
		vi.restoreAllMocks();
		window.history.replaceState(null, '', scope + '/presenter?copy=x');
		expect(markRequests(window, deck)).toBeUndefined();
	});

	it('표시의 출처·판·자리가 다르거나 고른 항목이 사라지면 쓰지 않는다', async () => {
		const client = start();
		for (const change of [{ workspace: 'team' }, { deck: 'other' }, { baked: true }, { revision: 'old' }, { target: { ...mark.target, at: 0 } }]) {
			await client.send({ ...mark, ...change });
		}
		expect(fetch).not.toHaveBeenCalled();
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list());
		expect(await client.send(mark, [], vi.fn().mockReturnValueOnce(true).mockReturnValue(false))).toEqual({ state: 'stale' });
		expect(posts()).toHaveLength(0);
	});

	it('원문이나 입력 판, 권한, 구간 또는 멈춤점이 달라지면 쓰지 않는다', async () => {
		const client = start();
		for (const first of [
			original(file, etag), original(file, tag, '0'), original({ ...file, id: 'other' }), original({ ...file, segments: [] }),
			original({ ...file, segments: segments.toReversed() }), original({ ...file, segments: [{ id: 'board-rules', beats: [{ at: 0.4 }] }] })
		]) {
			fetch.mockResolvedValueOnce(first);
			expect(await client.send(mark)).toEqual({ state: 'stale' });
		}
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list('new'));
		expect(await client.send(mark)).toEqual({ state: 'stale' });
		expect(posts()).toHaveLength(0);
		expect(localStorage.length).toBe(0);
	});

	it('실험의 덱 파일이 같아도 세대 또는 비교 입력이 바뀌면 쓰지 않는다', async () => {
		const client = start(boot('/w/team' + scope));
		const item = { ...mark, workspace: 'team', revision: comparison + '/' + generation };
		for (const patch of [{ input: 'new' }, { generation: 'new' }, { stops: 0 }]) {
			fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(Response.json({ generation, input: comparison, stops: stops.length, ...patch }));
			expect(await client.send(item)).toEqual({ state: 'stale' });
		}
		expect(posts()).toHaveLength(0);
	});

	it('빈 글, 크기 제한을 넘은 글, 범위 밖이거나 겹치는 번호·잘못된 영역은 네트워크로 내보내지 않는다', async () => {
		const client = start();
		for (const memo of ['   ', '말'.repeat(22000)]) expect(await client.send({ ...mark, memo })).toEqual({ state: 'invalid' });
		for (const pins of [[pin, pin], [{ ...pin, n: 21 }], [{ ...pin, n: 0 }], [{ ...pin, n: 2 }, pin],
			...[{ w: 0 }, { x: -1 }, { h: Infinity }, { w: 1280 }, { y: 719 }].map((change) => [{ ...pin, region: { ...pin.region, ...change } }])]) {
			expect(await client.send(mark, pins)).toEqual({ state: 'invalid' });
		}
		expect(fetch).not.toHaveBeenCalled();
	});
});

describe('한 번만 보내고 답을 따라가기', () => {
	it('같은 탭의 연타와 다른 탭의 동시 전송, 다시 열기에서 한 번만 쓴다. 다시 열린 요청은 최신 답만 보인다', async () => {
		const one = start();
		const two = start();
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list())
			.mockResolvedValueOnce(saved()).mockResolvedValueOnce(saved(response, 200)).mockResolvedValueOnce(saved(response, 200));
		const results = await Promise.all([one.send(mark), one.send(mark), two.send(mark)]);
		for (const result of results) expect(result).toEqual({ state: 'sent', id, status: 'open', reply: null });
		const reopened = start();
		const old = { ...mark, revision: 'older', memo: '다른 글로 바꿔도 같은 표시' };
		fetch.mockResolvedValueOnce(saved({ ...response, status: 'doing' }, 200))
			.mockResolvedValueOnce(saved({ ...response, status: 'done', reply: '고쳤습니다' }, 200))
			.mockResolvedValueOnce(saved({ ...response, text: response.text + '\n\n[이전 답]\n고쳤습니다\n\n[더 필요한 점]\n다시 확인' }, 200));
		expect(await reopened.send(old)).toEqual({ state: 'sent', id, status: 'doing', reply: null });
		expect(await reopened.check(old)).toEqual({ state: 'sent', id, status: 'done', reply: '고쳤습니다' });
		expect(await reopened.check(old)).toEqual({ state: 'sent', id, status: 'open', reply: null });
		expect(posts()).toHaveLength(1);
		expect(fetch.mock.calls.slice(3).every(([url]) => url === individual)).toBe(true);
		expect(JSON.stringify(localStorage)).not.toContain('고쳤습니다');
	});

	it('잠금이나 영속 기록이 없으면 쓰지 않는다. 저장처럼 보였어도 읽어 보지 못하면 중단한다', async () => {
		const client = start();
		const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('공간 부족'); })
			.mockImplementationOnce(() => {});
		for (let i = 0; i < 2; i++) {
			fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list());
			expect(await client.send(mark)).toEqual({ state: 'blocked' });
		}
		expect(set).toHaveBeenCalledTimes(2);
		vi.stubGlobal('navigator', {});
		expect(await client.send(mark)).toEqual({ state: 'blocked' });
		expect(posts()).toHaveLength(0);
	});

	it('쓰기 시작 뒤 결과를 잃거나 저장소가 가득 차도 다시 보내지 않는다', async () => {
		const client = start();
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockImplementationOnce(async () => {
			expect(client.local(mark)).toBe('pending');
			throw new Error('응답 유실');
		});
		expect(await client.send(mark)).toEqual({ state: 'pending' });
		expect(await start().send(mark)).toEqual({ state: 'pending' });
		expect(posts()).toHaveLength(1);
		const other = { ...mark, id: '2'.repeat(32) };
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockImplementationOnce(async () => {
			vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('공간 부족'); });
			return saved();
		});
		expect(await client.send(other)).toMatchObject({ state: 'sent', id });
		expect(await start().send(other)).toEqual({ state: 'pending' });
		expect(posts()).toHaveLength(2);
	});

	it('201 본문이 끊기면 그 파일 태그로만 복구한다. 다른 공간·덱, 모호한 목록은 거절한다', async () => {
		const row = { file: 'decks/demo/requests/' + id + '.json', deck: 'demo', id, etag };
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list())
			.mockResolvedValueOnce(new Response('{', { status: 201, headers: { etag } }))
			.mockResolvedValueOnce(Response.json({ workspace: 'team', requests: [row] }))
			.mockResolvedValueOnce(Response.json({ workspace: null, requests: [{ ...row, deck: 'other' }] }))
			.mockResolvedValueOnce(Response.json({ workspace: null, requests: [row, row] }))
			.mockResolvedValueOnce(Response.json({ workspace: null, requests: [{ ...row, etag: tag }, row] }))
			.mockResolvedValueOnce(saved(response, 200));
		expect(await start().send(mark)).toEqual({ state: 'pending' });
		expect(fetch).toHaveBeenCalledTimes(3);
		for (let i = 0; i < 3; i++) expect(await start().check(mark)).toEqual({ state: 'pending' });
		expect(await start().check(mark)).toEqual({ state: 'sent', id, status: 'open', reply: null });
		expect(start().local(mark)).toBe('sent');
		expect(posts()).toHaveLength(1);
		expect(fetch.mock.calls.at(-1)?.[0]).toBe(individual);
	});

	it('서버가 거절했을 때만 새 선택으로 다시 시도할 수 있다. 5xx는 결과 미확인이다', async () => {
		const client = start();
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockResolvedValueOnce(saved({}, 422))
			.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockResolvedValueOnce(saved({}, 503));
		expect(await client.send(mark)).toEqual({ state: 'refused', http: 422 });
		expect(client.local(mark)).toBe('unsent');
		expect(await client.send(mark)).toEqual({ state: 'pending' });
		expect(await start().send(mark)).toEqual({ state: 'pending' });
		expect(posts()).toHaveLength(2);
	});

	it('허브가 검사를 끝내지 못했으면 까닭을 건네고 다시 보낼 수 있다. 까닭을 읽지 못해도 거절이다', async () => {
		const client = start();
		const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
		for (const [body, result] of [
			[{ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }, { state: 'refused', http: 424, reason }],
			['{', { state: 'refused', http: 424 }]
		] as const) {
			fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list())
				.mockResolvedValueOnce(typeof body === 'string' ? new Response(body, { status: 424 }) : Response.json(body, { status: 424 }));
			expect(await client.send(mark)).toEqual(result);
			expect(client.local(mark)).toBe('unsent');
		}
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockResolvedValueOnce(saved());
		expect(await client.send(mark)).toMatchObject({ state: 'sent', id });
		expect(posts()).toHaveLength(3);
	});

	it('서버가 발급한 id가 아니거나 보낸 글·자리와 다른 201은 성공으로 읽지 않는다', async () => {
		const client = start();
		for (const [i, patch] of [{ id: '../other' }, { text: '다른 글' }, { target: { segment: 'board-life' } }, { status: 'doing' }].entries()) {
			const item = { ...mark, id: String(i).repeat(32) };
			fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockResolvedValueOnce(saved({ ...response, ...patch }));
			expect(await client.send(item)).toEqual({ state: 'pending' });
			expect(client.local(item)).toBe('pending');
			expect(await client.check(item)).toEqual({ state: 'pending' });
		}
		expect(fetch.mock.calls.filter(([url]) => url === collection)).toHaveLength(4);
	});

	it('거둔 요청, 다른 id·진행도·잘못된 답변은 미확인으로 두고 새로 보내지 않는다', async () => {
		const client = start();
		fetch.mockResolvedValueOnce(original()).mockResolvedValueOnce(list()).mockResolvedValueOnce(saved());
		await client.send(mark);
		for (const result of [saved({}, 404), saved({ ...response, id: '0' + id.slice(1) }, 200),
			saved({ ...response, target: { segment: 'board-rules', beat: 0.2 } }, 200), saved({ ...response, status: 'done' }, 200),
			saved({ ...response, status: 'done', reply: ' ' }, 200), saved({ ...response, reply: '글' }, 200)]) {
			fetch.mockResolvedValueOnce(result);
			expect(await client.send(mark)).toEqual({ state: 'unread', id });
		}
		expect(posts()).toHaveLength(1);
	});
});
