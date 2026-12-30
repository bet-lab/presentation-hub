import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ClipJson } from './edit.client.ts';
import { formatDeck, type AdjustJson, type DeckJson, type SegmentJson } from './format.wire.ts';
import { createEditorSession } from './editor-session.client.ts';
import type { Peek } from './editor.client.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import {
	clearReceived, deckChoices, openReceiver, placesIn, receive, sendSegments, settled, undoSent, type Receiver, type SendWay, type Sent
} from './segment-send.client.ts';

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, scenes: {},
	sceneMetas: { scenes: [{
		id: 'map', version: 1, name: '지도', kind: 'slide', fields: { label: { kind: 'text', label: '지명', description: null } },
		anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
	}] }
};
const scenes = generation.sceneMetas;
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { label: id + ' 지도' }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id, title: id + ' 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const names = (deck: DeckJson) => deck.segments.map(({ props }) => String(props.label).split(' ')[0]).join('');

const seen = new Map<string, string>();
/** 내용이 같으면 태그도 같다. */
function tagOf(text: string) {
	if (!seen.has(text)) seen.set(text, '"' + String(seen.size + 1).padStart(64, '0') + '"');
	return seen.get(text) ?? '';
}
let fresh = 0;
const freshId = () => 'new-' + ++fresh;
const stops: (() => void)[] = [];
afterEach(() => { for (const stop of stops.splice(0)) stop(); });

/** 두 덱의 파일과 저장 주소다. fault가 답을 주면 그 요청에는 그 답을 쓴다. */
function hub(...decks: DeckJson[]) {
	const files = new Map(decks.map((deck) => [deck.id, formatDeck(deck)]));
	const calls: { method: string; path: string; body: string; headers: Headers }[] = [];
	const state: {
		writable: boolean; held: string;
		fault: ((call: { method: string; path: string }, act: () => Response) => Response | Promise<Response> | null) | null;
	} = { writable: true, held: '', fault: null };
	const reply = (body: string | null, status: number, headers: Record<string, string> = {}) => new Response(body, { status, headers });
	const request = async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const path = String(input);
		const method = init.method ?? 'GET';
		const body = String(init.body ?? '');
		const headers = new Headers(init.headers);
		calls.push({ method, path, body, headers });
		const [, id = '', move] = /^\/api\/decks\/([^/]+)(\/move)?$/.exec(path) ?? [];
		const act = () => {
			const text = files.get(id);
			if (method === 'GET') return text === undefined ? reply('{"message":"덱이 없습니다."}', 404, { 'x-deck-missing': '1' }) :
				reply(text, 200, { etag: tagOf(text), 'x-deck-writable': state.writable ? '1' : '0', ...(state.held && { 'x-deck-held': state.held }) });
			if (!move) {
				if (text === undefined || tagOf(text) !== headers.get('if-match')) return reply('{"message":"바뀌었습니다."}', 412);
				files.set(id, body);
				return reply(null, 204, { etag: tagOf(body) });
			}
			const { to, from, deck } = JSON.parse(body);
			const sides = [{ side: 'from', name: id, tag: headers.get('if-match') }, { side: 'to', name: to.id, tag: to.etag }];
			const changed = sides.filter(({ name, tag }) => tagOf(files.get(name) ?? '') !== tag).map(({ side }) => side);
			if (changed.length) return Response.json({ changed, message: '그 사이 덱이 바뀌어 옮기지 않았습니다.' }, { status: 412 });
			files.set(id, formatDeck(from));
			files.set(to.id, formatDeck(deck));
			return Response.json({ commit: 'c'.repeat(40), from: { etag: tagOf(formatDeck(from)) }, to: { etag: tagOf(formatDeck(deck)) } });
		};
		return state.fault?.({ method, path }, act) ?? act();
	};
	const read = (id: string): DeckJson => JSON.parse(files.get(id) ?? '{}');
	/** 다른 탭에서 노트를 고친다. */
	const change = (id: string, notes = '다른 탭') => {
		const deck = read(id);
		files.set(id, formatDeck({ ...deck, segments: deck.segments.map((item) => ({ ...item, notes })) }));
	};
	return { files, calls, state, request, read, change, sent: () => calls.filter(({ method }) => method !== 'GET').map(({ method, path }) => method + ' ' + path) };
}

async function opened(server: ReturnType<typeof hub>, id = 'from', kept = vi.fn()) {
	const session = createEditorSession({
		id, generation, previews: {}, library: 0, position: null, onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(),
		publish: vi.fn(), kept, request: server.request
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	return session;
}

async function receiverOf(server: ReturnType<typeof hub>, id = 'to'): Promise<Receiver> {
	const read = await openReceiver({ id }, scenes, new AbortController().signal, server.request);
	if (!read.ok) throw new Error(read.message);
	return read.receiver;
}

const never = new AbortController().signal;
const from = () => deckOf('from', [row('a'), row('b', { part: 'p' }), row('c', { part: 'p' }), row('d')]);
const to = () => deckOf('to', [row('x'), row('y')]);

describe('받는 덱', () => {
	it('이 덱과 읽을 수 없는 덱은 고를 수 없고, 목록을 읽지 못하면 null이다', async () => {
		const list = {
			decks: [
				{ id: 'to', title: ' ', canvas: { w: 1280, h: 800 }, theme: 'night', segmentCount: 2, warnings: [], tag: '"1"' },
				{ id: 'from', title: '원본', canvas: { w: 1280, h: 720 }, theme: 'day', segmentCount: 1, warnings: [] }
			],
			unreadable: [{ id: 'broken', errors: [] }]
		};
		const request = vi.fn(async () => Response.json(list));
		expect(await deckChoices({ id: 'from', workspace: 'paper' }, never, request)).toEqual([
			{ id: 'to', title: 'to', canvas: { w: 1280, h: 800 }, theme: 'night', segmentCount: 2 }
		]);
		expect(request).toHaveBeenCalledWith('/w/paper/decks.json', expect.anything());
		expect(await deckChoices({ id: 'from' }, never, async () => Response.json({ decks: [{ id: 1 }] }))).toBeNull();
		expect(await deckChoices({ id: 'from' }, never, async () => new Response('', { status: 500 }))).toBeNull();
	});

	it('쓸 수 없으면 까닭을 적는다', async () => {
		const server = hub(to());
		const read = (id = 'to') => openReceiver({ id }, scenes, never, server.request);
		expect(await read()).toMatchObject({ ok: true, receiver: { deck: to(), tag: tagOf(formatDeck(to())) } });
		expect(await read('gone')).toEqual({ ok: false, message: '받는 덱이 삭제됐습니다. 다른 덱을 고르세요.' });
		server.state.writable = false;
		expect(await read()).toEqual({ ok: false, message: '받는 덱은 읽기 전용입니다.' });
		server.state.held = 'live';
		expect(await read()).toMatchObject({ ok: false, message: expect.stringContaining('허브 밖에서') });
		server.state.fault = () => new Response('', { status: 500 });
		expect(await read()).toEqual({ ok: false, message: '받는 덱을 읽지 못했습니다. 다시 시도하세요.' });
	});

	it('놓을 자리는 맨 앞, 마지막을 뺀 구간의 뒤, 맨 뒤다', () => {
		const view = { deck: from(), generation };
		expect(placesIn(view)).toEqual([
			{ value: 'first', label: '맨 앞' },
			{ value: 'after:a', label: '1번 「a 지도」 뒤' }, { value: 'after:b', label: '2번 「b 지도」 뒤' }, { value: 'after:c', label: '3번 「c 지도」 뒤' },
			{ value: 'last', label: '맨 뒤' }
		]);
		expect(placesIn({ ...view, deck: deckOf('empty', []) }).map(({ value }) => value)).toEqual(['first', 'last']);
	});
});

describe('받는 덱의 새 내용', () => {
	const clip: ClipJson = { deckId: 'from', canvas: { w: 1280, h: 800 }, segments: from().segments.slice(0, 3) };
	const put = (deck: DeckJson, place: Parameters<typeof receive>[2]['place'], redraw = false) =>
		receive({ deck, tag: '' }, clip, { place, redraw, freshId }, scenes);

	it('고른 자리에 새 id와 새 묶음 이름으로 넣고, 비율을 새로 적은 구간만 다시 그린다', () => {
		const done = put(to(), { after: 'x' }, true);
		if (!done.ok) throw new Error(done.message);
		expect(names(done.deck)).toBe('xabcy');
		expect(done.deck.segments.slice(1, 4).map(({ id }) => id)).toEqual(done.ids);
		const [a, b, c] = done.deck.segments.slice(1, 4);
		expect(a).not.toHaveProperty('part');
		expect(b?.part).toBe(c?.part);
		expect(['p', undefined]).not.toContain(b?.part);
		expect(a?.canvas).toEqual({ w: 1280, h: 800, fit: 'redraw' });
		const first = put(to(), 'first');
		expect(first.ok && names(first.deck)).toBe('abcxy');
		const last = put(to(), 'last');
		expect(last.ok && names(last.deck)).toBe('xyabc');
	});

	it('요소에 덧씌운 값은 그대로 옮기고, 만든 비율과 맞춤은 받는 덱의 비율과 다를 때 그대로 남긴다', () => {
		const adjust: AdjustJson[] = [
			{ at: '/label', font: 'body', size: 40, weight: 700, align: 'center', move: [12, -8], width: 300 },
			{ at: '1/2', text: 'a 지도', tag: 'p', of: 2, move: [0, 0] },
			{ at: '1', tag: 'div', of: 1, cols: [2, 1], swap: true }
		];
		const made = { w: 1280, h: 720, fit: 'redraw' } as const;
		const adjusted: ClipJson = { ...clip, segments: [row('a', { adjust }), row('b', { adjust, canvas: made })] };
		const send = (h: 720 | 800) => {
			const done = receive({ deck: { ...to(), canvas: { w: 1280, h } }, tag: '' }, adjusted, { place: 'last', redraw: false, freshId }, scenes);
			if (!done.ok) throw new Error(done.message);
			return done.deck.segments.slice(2);
		};
		expect(send(800).map((item) => [item.adjust, item.canvas])).toEqual([[adjust, undefined], [adjust, made]]);
		expect(send(720).map((item) => [item.adjust, item.canvas])).toEqual([[adjust, { w: 1280, h: 800 }], [adjust, undefined]]);
	});

	it('빈 덱에도 넣고, 고른 자리의 구간이 없으면 다른 자리에 넣지 않는다', () => {
		const empty = put(deckOf('empty', []), 'last');
		expect(empty.ok && names(empty.deck)).toBe('abc');
		expect(put(to(), { after: 'gone' })).toEqual({
			ok: false, message: '받는 덱이 그 사이 바뀌었습니다. 넣을 위치를 확인하고 다시 누르세요.'
		});
	});

	it('받는 덱에 넣을 수 없는 내용은 까닭을 돌려준다', () => {
		const broken = receive({ deck: to(), tag: '' }, { ...clip, segments: [row('a', { props: { label: 3 } })] }, { place: 'last', redraw: false, freshId }, scenes);
		expect(broken).toMatchObject({ ok: false, message: expect.stringMatching(/./) });
	});
});

describe('답을 받지 못한 이동', () => {
	const at = { moved: ['a', 'b'], ids: ['n', 'm'] };
	const [full, left] = [deckOf('from', [row('a'), row('b'), row('c')]), deckOf('from', [row('c')])];
	const [bare, received] = [deckOf('to', [row('x')]), deckOf('to', [row('x'), row('n'), row('m')])];
	it.each([
		['둘 다 바뀌었다', left, received, 'done', 'not-done'],
		['둘 다 그대로다', full, bare, 'not-done', 'done'],
		['원본만 바뀌었다', left, bare, 'unclear', 'unclear'],
		['받는 덱만 바뀌었다', full, received, 'unclear', 'unclear'],
		['원본에 일부만 남았다', deckOf('from', [row('a')]), received, 'unclear', 'unclear'],
		['원본을 읽지 못했다', null, received, 'unclear', 'unclear'],
		['받는 덱을 읽지 못했다', left, null, 'unclear', 'unclear']
	])('%s', (_, origin, target, moved, undone) => {
		expect(settled({ ...at, undo: false }, origin, target)).toBe(moved);
		expect(settled({ ...at, undo: true }, origin, target)).toBe(undone);
	});
});

describe('복사', () => {
	const copy = (session: Awaited<ReturnType<typeof opened>>, receiver: Receiver, request: typeof fetch, place: 'last' | { after: string } = 'last') =>
		sendSegments(session.actions, { way: 'copy', ids: ['b', 'a'], receiver, place, redraw: false }, never, request);

	it('저장하지 않은 편집이 있어도 지금 내용을 받는 덱 하나에만 쓰고, 되돌리면 앞 내용이다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		session.actions.commit({ kind: 'setProps', id: 'a', props: { label: '고친 이름' } });
		const result = await copy(session, await receiverOf(server), server.request, { after: 'x' });
		if (result.state !== 'sent') throw new Error(JSON.stringify(result));
		expect(server.sent()).toEqual(['PUT /api/decks/to']);
		expect(server.calls.at(-1)?.headers.get('x-deck-operations')).toBe('duplicate');
		expect(names(server.read('to'))).toBe('x고친by');
		expect(result.sent).toMatchObject({ way: 'copy', to: { id: 'to', title: 'to 덱' }, ids: server.read('to').segments.slice(1, 3).map(({ id }) => id) });
		expect(await undoSent(session.actions, result.sent, server.request)).toEqual({ state: 'done' });
		expect(server.read('to')).toEqual(to());
	});

	it('그 사이 받는 덱이 바뀌었으면 쓰지 않고 새 판을 준다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const receiver = await receiverOf(server);
		server.change('to');
		expect(await copy(session, receiver, server.request)).toEqual({ state: 'stale', receiver: await receiverOf(server) });
		expect(server.sent()).toEqual([]);
		const late = await receiverOf(server);
		server.state.fault = ({ method }) => { if (method === 'PUT') server.change('to', '보내는 사이'); return null; };
		expect(await copy(session, late, server.request)).toEqual({ state: 'stale', receiver: await receiverOf(server) });
		expect(names(server.read('to'))).toBe('xy');
	});

	it('답을 받지 못하면 받는 덱을 다시 읽어 결과를 가린다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const lost = () => { throw new Error('끊김'); };
		server.state.fault = ({ method }) => method === 'PUT' ? lost() : null;
		expect(await copy(session, await receiverOf(server), server.request)).toEqual({ state: 'failed', message: '복사하지 못했습니다. 받는 덱은 그대로입니다.' });
		server.state.fault = ({ method }, act) => { if (method === 'PUT') { act(); lost(); } return null; };
		expect(await copy(session, await receiverOf(server), server.request)).toMatchObject({ state: 'sent' });
		expect(names(server.read('to'))).toBe('xyab');
		let dead = false;
		const receiver = await receiverOf(server);
		server.state.fault = ({ method }) => { dead ||= method === 'PUT'; return dead ? lost() : null; };
		expect(await copy(session, receiver, server.request)).toEqual({ state: 'unclear', message: '복사했는지 확인하지 못했습니다. 받는 덱을 확인하세요.' });
	});

	it('검사를 끝내지 못했다는 답이 2분을 넘겨 와도 그 까닭을 알린다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const receiver = await receiverOf(server);
		const limits: number[] = [];
		vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { limits.push(ms); return new AbortController().signal; });
		onTestFinished(() => { vi.restoreAllMocks(); });
		const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
		server.state.fault = ({ method }) => method === 'PUT'
			? Response.json({ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }, { status: 424 }) : null;
		expect(await copy(session, receiver, server.request)).toEqual({ state: 'failed', message: '적용하지 않았습니다. ' + reason });
		expect(Math.max(...limits)).toBeGreaterThan(120_000);
		expect(names(server.read('to'))).toBe('xy');
	});

	it('이 탭에서 고르고 아직 저장하지 않은 그림이 든 구간은 이 덱을 저장한 뒤 복사한다', async () => {
		const server = hub(from(), to());
		let saved = false;
		const session = createEditorSession({
			id: 'from', generation, previews: {}, library: 0, position: null, onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(),
			publish: vi.fn(), request: async (url, init) => {
				if (String(url).endsWith('/from/media')) return new Response(null, { status: 204, headers: { 'x-deck-media': 'a'.repeat(32) } });
				const response = await server.request(url, init);
				saved ||= init?.method === 'PUT';
				return response;
			}
		});
		stops.push(session.dispose);
		await session.saving.refresh();
		const picked = await session.actions.media(new File(['그림'], 'a.png'));
		if (!picked.ok) throw new Error(picked.message);
		session.actions.commit({ kind: 'setProps', id: 'b', props: { label: picked.ref } });
		expect(session.actions.unsent(picked.ref)).toBeInstanceOf(File);
		const copied = await copy(session, await receiverOf(server), async (url, init) => {
			expect(saved).toBe(true);
			return server.request(url, init);
		});
		expect(copied).toMatchObject({ state: 'sent' });
		expect(session.actions.unsent(picked.ref)).toBe(false);
		expect(server.sent()).toEqual(['PUT /api/decks/from', 'PUT /api/decks/to']);
	});

	it('그 그림을 저장하지 못하면 복사를 시작하지 않는다. 다른 구간의 그림이면 저장을 기다리지 않는다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const picked = await session.actions.media(new File(['그림'], 'a.png'));
		if (!picked.ok) throw new Error(picked.message);
		session.actions.commit({ kind: 'setProps', id: 'd', props: { label: picked.ref } });
		const receiver = await receiverOf(server);
		expect(await copy(session, receiver, server.request)).toMatchObject({ state: 'sent' });
		expect(server.sent()).toEqual(['PUT /api/decks/to']);
		// 그림을 받지 않으면 이 덱의 저장이 거절된다.
		server.state.fault = ({ method, path }) => method === 'POST' && path.endsWith('/media') ? Response.json({ message: '거절' }, { status: 422 }) : null;
		expect(await sendSegments(
			session.actions, { way: 'copy', ids: ['d'], receiver: await receiverOf(server), place: 'last', redraw: false }, never, server.request
		)).toEqual({ state: 'blocked' });
		expect(server.sent().filter((line) => line === 'PUT /api/decks/to')).toHaveLength(1);
	});

	it('편집기를 떠난 뒤에 받는 덱이 바뀌어 쓰지 않았어도 바뀌었다고 답한다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const leaving = new AbortController();
		const receiver = await receiverOf(server);
		server.state.fault = ({ method }) => {
			if (method !== 'PUT') return null;
			leaving.abort();
			server.change('to');
			return null;
		};
		const request: typeof fetch = async (url, init) => {
			init?.signal?.throwIfAborted();
			return server.request(url, init);
		};
		expect(await sendSegments(session.actions, { way: 'copy', ids: ['a'], receiver, place: 'last', redraw: false }, leaving.signal, request))
			.toMatchObject({ state: 'stale' });
	});

	it('뒤에 고친 받는 덱은 되돌리지 않고, 거절되면 그 까닭을 돌려준다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		server.state.fault = ({ method }) => method === 'PUT' ? Response.json({ message: '이 기기에 없는 영상입니다.' }, { status: 422 }) : null;
		expect(await copy(session, await receiverOf(server), server.request)).toEqual({ state: 'failed', message: '이 기기에 없는 영상입니다.' });
		server.state.fault = null;
		const result = await copy(session, await receiverOf(server), server.request);
		if (result.state !== 'sent') throw new Error('보내지 못했다');
		server.change('to');
		const kept = server.files.get('to');
		expect(await undoSent(session.actions, result.sent, server.request)).toEqual({ state: 'changed' });
		expect(server.files.get('to')).toBe(kept);
	});
});

describe('이동', () => {
	const move = (session: Awaited<ReturnType<typeof opened>>, receiver: Receiver, request: typeof fetch, ids = ['a', 'b']) =>
		sendSegments(session.actions, { way: 'move', ids, receiver, place: 'last', redraw: false }, never, request);
	async function moved(ids?: string[]) {
		const server = hub(from(), to());
		const session = await opened(server);
		const result = await move(session, await receiverOf(server), server.request, ids);
		if (result.state !== 'sent') throw new Error(JSON.stringify(result));
		return { server, session, sent: result.sent };
	}

	it('쌓인 편집을 먼저 저장하고 요청 하나로 옮긴 뒤 다음 구간을 고른다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		session.actions.commit({ kind: 'setNotes', id: 'd', notes: '먼저 저장' });
		const result = await move(session, await receiverOf(server), server.request);
		expect(result.state).toBe('sent');
		expect(server.sent()).toEqual(['PUT /api/decks/from', 'POST /api/decks/from/move']);
		expect(names(server.read('from'))).toBe('cd');
		expect(names(server.read('to'))).toBe('xyab');
		expect(server.read('from').segments.at(-1)?.notes).toBe('먼저 저장');
		expect(session.actions.current().segment?.id).toBe('c');
	});

	it('쓰는 버전만 옮기고, 함께 지워진 버전의 수를 알리며, 되돌리면 버전까지 돌아온다', async () => {
		const other = { id: 'b', name: '다른 글', scene: 'map', sceneVersion: 1, seed: 2, props: { label: '쓰지 않는 글' }, beats: [] };
		const origin = deckOf('from', [row('a', { takes: [{ id: 'a', name: '지금', use: true }, other] }), row('d')]);
		for (const way of ['copy', 'move'] as const) {
			const server = hub(origin, to());
			const session = await opened(server);
			const result = await sendSegments(
				session.actions, { way, ids: ['a'], receiver: await receiverOf(server), place: 'last', redraw: false }, never, server.request
			);
			if (result.state !== 'sent') throw new Error(JSON.stringify(result));
			expect(result.sent.kept).toBe(way === 'move' ? 1 : 0);
			expect(names(server.read('to'))).toBe('xya');
			expect(server.files.get('to')).not.toMatch(/takes|쓰지 않는 글/);
			expect(server.read('from').segments.map(({ id }) => id)).toEqual(way === 'move' ? ['d'] : ['a', 'd']);
			expect(await undoSent(session.actions, result.sent, server.request)).toEqual({ state: 'done' });
			expect([server.read('from'), server.read('to')]).toEqual([origin, to()]);
		}
	});

	it.each([['쌓인 편집이 있어도', true], ['쌓인 편집이 없어도', false]])(
		'받는 덱을 다시 읽는 사이에 변경 알림이 오면 %s 요청 하나로 옮긴다', async (_, edited) => {
			const server = hub(from(), to());
			const session = await opened(server);
			const receiver = await receiverOf(server);
			if (edited) session.actions.commit({ kind: 'setNotes', id: 'd', notes: '먼저 저장' });
			let told = false;
			server.state.fault = ({ method, path }, act) => {
				if (method !== 'GET') return null;
				if (path === '/api/decks/from') return new Promise((resolve) => setTimeout(() => resolve(act()), 20));
				if (!told) {
					told = true;
					void session.saving.refresh();
				}
				return null;
			};
			expect(await move(session, receiver, server.request)).toMatchObject({ state: 'sent' });
			expect(server.sent()).toEqual([...edited ? ['PUT /api/decks/from'] : [], 'POST /api/decks/from/move']);
			expect(names(server.read('from'))).toBe('cd');
		});

	it('되돌리면 두 덱이 처음 내용이고, 함께 되돌린 이동은 다시 실행할 수 없다', async () => {
		const { server, session, sent } = await moved();
		session.actions.commit({ kind: 'setNotes', id: 'd', notes: '옮긴 뒤' });
		session.step('undo');
		expect(await undoSent(session.actions, sent, server.request)).toEqual({ state: 'done' });
		expect([server.read('from'), server.read('to')]).toEqual([from(), to()]);
		expect(session.actions.current().deck).toEqual(from());
		expect(session.step('redo')).toBe(false);
		expect(session.actions.stands(sent.op ?? { kind: 'remove', ids: [] })).toBe(false);
	});

	it('요소의 값을 여러 구간에 적은 편집과 이동이 한 이력에서 차례로 되돌아가고 다시 실행된다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const { actions } = session;
		const sizes = () => actions.current().deck.segments.map(({ id, adjust }) => id + (adjust?.[0]?.size ?? '')).join(' ');
		const spread = (id: string, ids: string[], size: number) =>
			({ kind: 'spreadAdjust' as const, id, ids, items: [{ place: { at: '/label' }, values: { size } }, { place: { at: '1/2', tag: 'p', of: 2 }, values: null }] });
		expect(actions.commit(spread('a', ['b', 'c'], 40))).toBe(true);
		const result = await move(session, await receiverOf(server), server.request);
		if (result.state !== 'sent' || !result.sent.op) throw new Error(JSON.stringify(result));
		const { op } = result.sent;
		expect(server.read('to').segments.map(({ adjust }) => adjust)).toEqual([undefined, undefined, undefined, [{ at: '/label', size: 40 }]]);
		expect(actions.commit(spread('c', ['d'], 60))).toBe(true);
		const steps = ['a b c d', 'a b40 c40 d', 'c40 d', 'c40 d60'];
		const seen = [sizes()];
		for (let step = 0; step < 3; step++) {
			session.step('undo');
			seen.unshift(sizes());
		}
		expect(seen).toEqual(steps);
		expect(actions.stands(op)).toBe(false);
		session.step('redo');
		session.step('redo');
		expect([sizes(), actions.stands(op)]).toEqual([steps[2], true]);

		// 잊은 이동과 그 뒤의 편집만 다시 실행할 수 없다. 앞의 편집은 남는다.
		session.step('undo');
		actions.forget(result.sent.moved);
		session.step('redo');
		expect(sizes()).toBe(steps[1]);
		session.step('undo');
		expect(sizes()).toBe(steps[0]);
		session.step('redo');
		expect(sizes()).toBe(steps[1]);
	});

	it('그 뒤에 어느 덱이든 고쳤거나 다른 구간을 또 옮겼으면 되돌리지 않는다', async () => {
		const edited = await moved();
		edited.session.actions.commit({ kind: 'setNotes', id: 'd', notes: '뒤에 고침' });
		expect(await undoSent(edited.session.actions, edited.sent, edited.server.request)).toEqual({ state: 'changed' });
		const received = await moved();
		received.server.change('to');
		expect(await undoSent(received.session.actions, received.sent, received.server.request)).toEqual({ state: 'changed' });
		const twice = await moved();
		const next = await move(twice.session, await receiverOf(twice.server), twice.server.request, ['d']);
		if (next.state !== 'sent') throw new Error('다시 옮기지 못했다');
		expect(await undoSent(twice.session.actions, twice.sent, twice.server.request)).toEqual({ state: 'changed' });
		expect(names(twice.server.read('to'))).toBe('xyabd');
		expect(await undoSent(twice.session.actions, next.sent, twice.server.request)).toEqual({ state: 'done' });
		expect(await undoSent(twice.session.actions, twice.sent, twice.server.request)).toEqual({ state: 'done' });
		expect([twice.server.read('from'), twice.server.read('to')]).toEqual([from(), to()]);
	});

	it('장면이 다시 지어져 이력이 비었으면 뒤에 고친 것과 다르게 답한다', async () => {
		const { server, session, sent } = await moved();
		await session.update({ generation: { ...generation, id: 'f'.repeat(16) }, previews: {}, library: 0 });
		expect(await undoSent(session.actions, sent, server.request)).toEqual({ state: 'reset' });
		server.change('from');
		await session.saving.refresh();
		expect(await undoSent(session.actions, sent, server.request)).toEqual({ state: 'changed' });
	});

	it('저장이 막혀 있으면 시작하지 않고, 원본이나 받는 덱이 바뀌면 옮기지 않는다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		const receiver = await receiverOf(server);
		server.state.fault = ({ method }) => method === 'POST' ? Response.json({ message: '옮기지 않았습니다.' }, { status: 412 }) : null;
		expect(await move(session, receiver, server.request)).toEqual({ state: 'failed', message: '옮기지 않았습니다.' });
		server.state.fault = ({ method }) => {
			if (method !== 'POST') return null;
			server.change('to');
			return Response.json({ message: '옮기지 않았습니다.' }, { status: 412 });
		};
		expect(await move(session, receiver, server.request)).toMatchObject({ state: 'stale' });
		server.state.fault = null;
		server.change('from');
		expect(await move(session, await receiverOf(server), server.request)).toEqual({ state: 'gone', message: '그 사이 덱이 바뀌어 옮기지 않았습니다.' });
		expect(session.actions.current().deck).toEqual(server.read('from'));
		session.actions.commit({ kind: 'setNotes', id: 'd', notes: '저장 못 함' });
		server.state.fault = ({ method }) => method === 'PUT' ? Response.json({ message: '거절' }, { status: 422 }) : null;
		expect(await move(session, await receiverOf(server), server.request)).toEqual({ state: 'blocked' });
		expect(server.sent().filter((line) => line.startsWith('POST'))).toHaveLength(3);
	});

	it('고른 구간이 원본에서 없어졌으면 보내지 않는다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		session.actions.commit({ kind: 'remove', ids: ['a'] });
		expect(await move(session, await receiverOf(server), server.request)).toEqual({ state: 'failed', message: '고른 슬라이드가 바뀌었습니다. 다시 고르세요.' });
		expect(names(server.read('to'))).toBe('xy');
	});

	it('답을 받지 못했으면 두 덱을 읽어, 옮겨졌으면 성공으로 잇고 아니면 그대로라고 답한다', async () => {
		const lost = () => { throw new Error('끊김'); };
		const server = hub(from(), to());
		const session = await opened(server);
		server.state.fault = ({ method }) => method === 'POST' ? lost() : null;
		expect(await move(session, await receiverOf(server), server.request)).toEqual({ state: 'failed', message: '옮기지 못했습니다. 두 덱 모두 그대로입니다.' });
		server.state.fault = ({ method }, act) => { if (method === 'POST') { act(); lost(); } return null; };
		const result = await move(session, await receiverOf(server), server.request);
		if (result.state !== 'sent') throw new Error(JSON.stringify(result));
		expect(result.sent.undoable).toBe(true);
		server.state.fault = null;
		expect(await undoSent(session.actions, result.sent, server.request)).toEqual({ state: 'done' });
		expect(server.read('from')).toEqual(from());
		let dead = false;
		const receiver = await receiverOf(server);
		server.state.fault = ({ method }) => { dead ||= method === 'POST'; return dead ? lost() : null; };
		expect(await move(session, receiver, server.request)).toEqual({ state: 'unclear', message: '옮겼는지 확인하지 못했습니다. 두 덱을 확인하세요.' });
	});

	it('답을 잃은 사이 원본에 다른 편집이 얹혔으면 옮긴 것은 알리되 되돌리기는 주지 않는다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		server.state.fault = ({ method }, act) => {
			if (method !== 'POST') return null;
			act();
			server.change('from');
			throw new Error('끊김');
		};
		const result = await move(session, await receiverOf(server), server.request);
		expect(result).toMatchObject({ state: 'sent', sent: { undoable: false } });
		expect(session.actions.current().deck).toEqual(server.read('from'));
	});

	it('되돌리기의 답을 잃어도 두 덱을 읽어 결과를 가린다', async () => {
		const { server, session, sent } = await moved();
		server.state.fault = ({ method }) => { if (method === 'POST') throw new Error('끊김'); return null; };
		expect(await undoSent(session.actions, sent, server.request)).toEqual({ state: 'failed', message: '되돌리지 못했습니다. 두 덱 모두 그대로입니다.' });
		server.state.fault = ({ method }, act) => { if (method === 'POST') { act(); throw new Error('끊김'); } return null; };
		expect(await undoSent(session.actions, sent, server.request)).toEqual({ state: 'done' });
		expect([server.read('from'), server.read('to')]).toEqual([from(), to()]);
	});
});

describe('창을 연 뒤에 지난 판이 나타났을 때', () => {
	/** 글을 고치기 전이고 d가 없으며 old가 있던 판 */
	const past = (): Peek => ({
		deck: deckOf('from', [row('a', { props: { label: '옛 글' }, notes: '옛 노트' }), row('b', { part: 'p' }), row('c', { part: 'p' }), row('old')]),
		commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: []
	});
	async function late() {
		const server = hub(from(), to());
		const session = await opened(server);
		session.actions.commit({ kind: 'setProps', id: 'a', props: { label: '지금 글' } });
		session.actions.commit({ kind: 'setNotes', id: 'a', notes: '지금 노트' });
		const receiver = await receiverOf(server);
		session.peek(past());
		const send = (way: SendWay, ids: string[]) =>
			sendSegments(session.actions, { way, ids, receiver, place: 'last', redraw: false }, never, server.request);
		return { server, session, send, received: () => server.read('to').segments.slice(2).map(({ props, notes }) => [props.label, notes]) };
	}

	it('이동은 지금 글을 보내고 지금 판으로 돌아오며, 되돌리면 지금 글이 돌아온다', async () => {
		const { server, session, send, received } = await late();
		const result = await send('move', ['a']);
		expect(received()).toEqual([['지금 글', '지금 노트']]);
		expect(names(server.read('from'))).toBe('bcd');
		expect(session.actions.current()).toMatchObject({ peek: null, segment: { id: 'b' } });
		if (result.state !== 'sent') throw new Error(JSON.stringify(result));
		expect(await undoSent(session.actions, result.sent, server.request)).toEqual({ state: 'done' });
		expect(server.read('from').segments[0]).toMatchObject({ props: { label: '지금 글' }, notes: '지금 노트' });
		expect(server.read('to')).toEqual(to());
	});

	it('복사도 지금 글을 보내고, 보던 판은 그대로 둔다', async () => {
		const { session, send, received } = await late();
		expect(await send('copy', ['a'])).toMatchObject({ state: 'sent' });
		expect(received()).toEqual([['지금 글', '지금 노트']]);
		expect(session.actions.current().peek?.commit).toBe('1'.repeat(40));
	});

	it.each<SendWay>(['copy', 'move'])('보던 판에 없는 지금 판의 구간도 보낸다(%s)', async (way) => {
		const { send, received } = await late();
		expect(await send(way, ['d'])).toMatchObject({ state: 'sent' });
		expect(received()).toEqual([['d 지도', undefined]]);
	});

	it.each<SendWay>(['copy', 'move'])('지금 판에 없고 보던 판에만 있는 구간은 보내지 않는다(%s)', async (way) => {
		const { server, send } = await late();
		expect(await send(way, ['old'])).toEqual({ state: 'failed', message: '고른 슬라이드가 바뀌었습니다. 다시 고르세요.' });
		expect([names(server.read('to')), server.read('from').segments.length]).toEqual(['xy', 4]);
	});

	it('지금 판의 구간에 아직 올리지 않은 그림이 있으면 이 덱을 저장한 뒤 복사한다', async () => {
		const server = hub(from(), to());
		const session = await opened(server);
		server.state.fault = ({ path }) =>
			path.endsWith('/from/media') ? new Response(null, { status: 204, headers: { 'x-deck-media': 'a'.repeat(32) } }) : null;
		const picked = await session.actions.media(new File(['그림'], 'a.png'));
		if (!picked.ok) throw new Error(picked.message);
		session.actions.commit({ kind: 'setProps', id: 'b', props: { label: picked.ref } });
		const receiver = await receiverOf(server);
		session.peek(past());
		expect(await sendSegments(
			session.actions, { way: 'copy', ids: ['b'], receiver, place: 'last', redraw: false }, never, server.request
		)).toMatchObject({ state: 'sent' });
		expect(server.sent().filter((line) => line.startsWith('PUT'))).toEqual(['PUT /api/decks/from', 'PUT /api/decks/to']);
		expect(server.read('to').segments[2]?.props.label).toBe(picked.ref);
	});
});

describe('편집기의 되돌리기로 돌아온 구간', () => {
	async function back() {
		const server = hub(from(), to());
		const session = await opened(server);
		const result = await sendSegments(session.actions, { way: 'move', ids: ['a', 'b'], receiver: await receiverOf(server), place: 'first', redraw: false }, never, server.request);
		if (result.state !== 'sent') throw new Error('옮기지 못했다');
		session.step('undo');
		return { server, session, sent: result.sent };
	}
	const clear = (part: { server: ReturnType<typeof hub>; session: Awaited<ReturnType<typeof opened>>; sent: Sent }) =>
		clearReceived(part.session.actions, part.sent, part.server.request);

	it('원본의 저장을 마친 뒤 받는 덱의 지금 판에서 그 구간만 뺀다', async () => {
		const part = await back();
		part.server.change('to', '받는 쪽 편집');
		expect(await clear(part)).toEqual({ state: 'done' });
		expect(names(part.server.read('from'))).toBe('abcd');
		expect(names(part.server.read('to'))).toBe('xy');
		expect(part.server.read('to').segments[0]?.notes).toBe('받는 쪽 편집');
		expect(part.server.calls.at(-1)?.headers.get('x-deck-operations')).toBe('remove');
		expect(await clear(part)).toEqual({ state: 'done' });
	});

	it('지우는 요청을 보내기 전에 그 이동을 다시 실행할 수 없게 하고, 요청이 실패해도 돌려 놓지 않는다', async () => {
		const part = await back();
		const redone: boolean[] = [];
		part.server.state.fault = ({ method, path }) => {
			if (method !== 'PUT' || !path.endsWith('/to')) return null;
			redone.push(part.session.step('redo'));
			return Response.json({ message: '거절' }, { status: 422 });
		};
		expect(await clear(part)).toEqual({ state: 'failed', message: '거절' });
		expect(redone).toEqual([false]);
		expect(part.session.step('redo')).toBe(false);
		expect([names(part.server.read('from')), names(part.server.read('to'))]).toEqual(['abcd', 'abxy']);
	});

	it('받는 덱에 남은 것이 없어도 그 이동은 다시 실행할 수 없다', async () => {
		const part = await back();
		part.server.files.set('to', formatDeck(to()));
		expect(await clear(part)).toEqual({ state: 'done' });
		expect(part.session.step('redo')).toBe(false);
	});

	it('받는 덱을 읽는 사이에 다시 실행했으면 지우지 않는다', async () => {
		const part = await back();
		part.server.state.fault = ({ method, path }) => {
			if (method === 'GET' && path.endsWith('/to')) part.session.step('redo');
			return null;
		};
		expect(await clear(part)).toMatchObject({ state: 'failed', message: expect.stringContaining('저장되지 않아') });
		expect(names(part.server.read('to'))).toBe('abxy');
	});

	it.each([
		{ name: '거절되면 지우지 않는다', refused: true, state: 'failed', left: 'abxy' },
		{ name: '저장되면 지운다', refused: false, state: 'done', left: 'xy' }
	])('받는 덱을 읽는 사이에 다시 실행한 것이 저장되고 또 되돌렸으면 원본을 다시 저장하고, $name', async ({ refused, state, left }) => {
		const part = await back();
		let undone = false;
		part.server.state.fault = async ({ method, path }, act) => {
			if (method === 'GET' && path.endsWith('/to')) {
				part.session.step('redo');
				await vi.waitFor(() => expect(names(part.server.read('from'))).toBe('cd'), { timeout: 5_000 });
				part.session.step('undo');
				undone = true;
			}
			if (refused && undone && method === 'PUT' && path.endsWith('/from')) return Response.json({ message: '거절' }, { status: 422 });
			return act();
		};
		expect(await clear(part)).toMatchObject({ state });
		expect(names(part.server.read('from'))).toBe(refused ? 'cd' : 'abcd');
		expect(names(part.server.read('to'))).toBe(left);
	});

	it('받는 덱을 읽는 사이에 다른 탭이 그 구간을 뺀 원본을 저장해 충돌했으면 지우지 않는다', async () => {
		const part = await back();
		part.server.state.fault = ({ method, path }) => {
			if (method === 'GET' && path.endsWith('/to')) {
				part.session.actions.commit({ kind: 'setDeck', title: '고치는 중' });
				part.server.files.set('from', formatDeck(deckOf('from', from().segments.slice(2))));
			}
			return null;
		};
		expect(await clear(part)).toMatchObject({ state: 'failed', message: expect.stringContaining('저장되지 않아') });
		expect(names(part.server.read('to'))).toBe('abxy');
	});

	it('다시 실행으로 원본에서 빠졌거나 원본을 저장하지 못했으면 지우지 않는다', async () => {
		const part = await back();
		part.session.step('redo');
		expect(await clear(part)).toMatchObject({ state: 'failed' });
		part.session.step('undo');
		part.server.state.fault = ({ method, path }) => method === 'PUT' && path.endsWith('/from') ? Response.json({ message: '거절' }, { status: 422 }) : null;
		expect(await clear(part)).toMatchObject({ state: 'failed' });
		expect(names(part.server.read('to'))).toBe('abxy');
	});

	it('지난 판을 보고 있으면 그 판이 아니라 지금 판에 돌아왔는지 본다', async () => {
		const part = await back();
		part.session.step('redo');
		const past = { deck: from(), commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] };
		part.session.peek(past);
		expect(await clear(part)).toMatchObject({ state: 'failed', message: expect.stringContaining('저장되지 않아') });
		expect(names(part.server.read('to'))).toBe('abxy');
	});
});

/** 구간이 원본에만 남은 뒤에 되돌리기나 다시 실행으로 그 구간이 빠지면 두 덱에서 모두 사라진다. */
describe('원본에 돌아온 구간을 받는 덱에서 지웠을 때', () => {
	const past = (deck = from()): Peek =>
		({ deck, commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] });
	async function moving(ids = ['a'], first?: (session: ReturnType<typeof createEditorSession>) => void) {
		const server = hub(from(), to());
		const kept = vi.fn();
		const session = await opened(server, 'from', kept);
		const edit = (notes: string) => { session.actions.commit({ kind: 'setNotes', id: 'c', notes }); };
		const restore = (op: Parameters<typeof session.restore>[0]) => {
			session.peek(past(op.deck));
			expect(session.restore(op)).toBe(true);
			return op;
		};
		edit('옮기기 전');
		first?.(session);
		const result = await sendSegments(session.actions, { way: 'move', ids, receiver: await receiverOf(server), place: 'last', redraw: false }, never, server.request);
		if (result.state !== 'sent') throw new Error(JSON.stringify(result));
		return {
			server, session, kept, edit, restore,
			clear: () => clearReceived(session.actions, result.sent, server.request),
			both: () => [names(server.read('from')), names(server.read('to'))],
			now: () => [names(session.now()), session.now().segments.find(({ id }) => id === 'c')?.notes]
		};
	}

	it.each([
		['덱 전체를', { kind: 'restoreDeck', deck: from() }],
		['구간 하나를', { kind: 'restoreSegment', deck: from(), id: 'a' }]
	] as const)('%s 되돌린 것을 취소하거나 ⌘Z를 눌러도 원본에서 빠지지 않고, 그 뒤의 편집만 되돌아간다', async (_, op) => {
		const { session, kept, edit, restore, clear, both, now } = await moving();
		restore(op);
		edit('되돌린 뒤');
		expect(await clear()).toEqual({ state: 'done' });
		expect(both()).toEqual(['abcd', 'xy']);
		expect(session.step('undo')).toBe(true);
		expect(now()).toEqual(['abcd', op.kind === 'restoreDeck' ? undefined : '옮기기 전']);
		expect(session.takeBack(op)).toBe(false);
		expect(session.step('undo')).toBe(false);
		expect(session.step('redo')).toBe(true);
		await session.saving.flush();
		expect(both()).toEqual(['abcd', 'xy']);
		expect(kept).toHaveBeenCalledOnce();
	});

	it('여럿을 하나씩 되돌렸으면 마지막에 돌아온 구간의 칸까지 거두고, 그 뒤에 되돌린 다른 구간은 취소할 수 있다', async () => {
		const { session, kept, restore, clear, now } = await moving(['a', 'd']);
		restore({ kind: 'restoreSegment', deck: from(), id: 'd' });
		restore({ kind: 'restoreSegment', deck: from(), id: 'a' });
		const other = restore({ kind: 'restoreSegment', deck: deckOf('from', [row('e')]), id: 'e' });
		expect(await clear()).toEqual({ state: 'done' });
		expect(kept).not.toHaveBeenCalled();
		expect(session.takeBack(other)).toBe(true);
		expect(now()[0]).toBe('abcd');
		expect(session.step('undo')).toBe(false);
	});

	it('바깥 변경으로 이력이 비어 그 이동이 없어도, 구간이 돌아온 칸은 거슬러 가지 않는다', async () => {
		const { server, session, restore, clear, both } = await moving();
		server.change('from', '바깥 편집');
		await session.saving.refresh();
		restore({ kind: 'restoreSegment', deck: from(), id: 'a' });
		expect(await clear()).toEqual({ state: 'done' });
		expect(session.step('undo')).toBe(false);
		expect(both()).toEqual(['abcd', 'xy']);
	});

	it('⌘Z로 돌아온 구간이면 이동과 그 뒤의 편집만 거두고, 이동 앞의 편집은 되돌릴 수 있다', async () => {
		const { session, kept, clear, now } = await moving();
		session.step('undo');
		expect(await clear()).toEqual({ state: 'done' });
		expect(session.step('redo')).toBe(false);
		expect(session.step('undo')).toBe(true);
		expect(now()).toEqual(['abcd', undefined]);
		expect(kept).not.toHaveBeenCalled();
	});

	it('새로 넣은 구간을 옮겼다가 ⌘Z로 돌려놓고 다른 것을 고쳤어도, 넣기와 그 앞의 편집까지 되돌릴 수 있다', async () => {
		const { session, edit, clear, both, now } = await moving(['n'], ({ actions }) => {
			actions.commit({ kind: 'insert', index: 0, id: 'n', scene: 'map', seed: 1, props: { label: 'n 지도' } });
		});
		session.step('undo');
		edit('돌아온 뒤');
		expect(await clear()).toEqual({ state: 'done' });
		expect(both()).toEqual(['nabcd', 'xy']);
		const seen = [now()];
		while (session.step('undo')) seen.push(now());
		expect(seen).toEqual([['nabcd', '돌아온 뒤'], ['nabcd', '옮기기 전'], ['abcd', '옮기기 전'], ['abcd', undefined]]);
	});

	it('되돌린 뒤에 지웠다가 ⌘Z로 돌려놓은 구간을 다시 실행으로 빼지 않는다', async () => {
		const { session, restore, clear, both } = await moving();
		restore({ kind: 'restoreSegment', deck: from(), id: 'a' });
		session.actions.commit({ kind: 'remove', ids: ['a'] });
		session.step('undo');
		expect(await clear()).toEqual({ state: 'done' });
		expect([session.step('redo'), session.step('undo')]).toEqual([false, false]);
		expect(both()).toEqual(['abcd', 'xy']);
	});

	it('이력에서 되돌린 뒤에 옮겼다가 ⌘Z로 돌려놓았어도, 되돌린 것을 취소해 두 덱에서 모두 빼지 않는다', async () => {
		const op = { kind: 'restoreSegment', deck: from(), id: 'a' } as const;
		const { session, kept, clear, both } = await moving(['a'], (tab) => {
			tab.actions.commit({ kind: 'remove', ids: ['a'] });
			tab.peek(past());
			tab.restore(op);
		});
		session.step('undo');
		expect(await clear()).toEqual({ state: 'done' });
		expect([session.takeBack(op), session.step('undo'), session.step('redo')]).toEqual([false, false, false]);
		expect(both()).toEqual(['abcd', 'xy']);
		expect(kept).toHaveBeenCalledOnce();
	});
});
