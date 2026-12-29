import { afterEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { noteStore } from './notes-store.client.ts';
import { changeNotes, readNoteFile } from './notes.wire.ts';

const path = '/decks/one';
const original = '"' + 'a'.repeat(64) + '"';
const written = '"' + 'b'.repeat(64) + '"';
const screen = 'c'.repeat(64);
const first = 'e'.repeat(64);
const second = 'd'.repeat(64);
const home = window.location.href;
const active = {
	scene: 'title', sceneVersion: 3, props: { title: '제목', notes: '그림의 글' },
	id: 'opening', notes: '본문', beats: [{ at: 0.7, notes: '멈춤점', dur: 100 }, { at: 1 }],
	takes: [{ id: 'use', use: true }, { id: 'unused', notes: '보관 중', beats: [{ at: 0.2, notes: '다른 멈춤점' }] }]
};
const file = { v: 1, id: 'one', segments: [active, { id: 'other', notes: '다른 장', beats: [] }] };
const headers = (etag: string, writable = '1') => ({ etag, 'x-deck-writable': writable });
const setup = (base = path, tag = original, input = first) => {
	window.history.replaceState(null, '', base + '/presenter#presenter&s=' + '1'.repeat(32));
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', title: '제목', canvas: { w: 1280, h: 720 }, tag, screen,
		stops: [0, 1].map((beat) => ({ segment: 0, beat, notes: '본문', beatNotes: beat ? '멈춤점' : null })),
		frame: base + '/card?input=' + input
	}), window.location.href);
	if (!(deck instanceof PresenterDeck)) throw new Error('부트 값을 읽어야 한다');
	return deck;
};
afterEach(() => {
	window.history.replaceState(null, '', home);
	window.localStorage.clear();
	vi.unstubAllGlobals();
});

it('노트 두 칸을 지워도 쓰지 않는 버전·멈춤점의 시각·props와 다른 슬라이드를 그대로 둔다', () => {
	const source = readNoteFile(file, 'one');
	const [arrival, beat] = setup().stops;
	if (!source || !arrival || !beat) throw new Error('시험 자료를 읽지 못했다');
	expect(changeNotes(source, arrival, { beatNotes: '없는 멈춤점' })).toBeNull();
	const result = changeNotes(source, beat, { notes: '', beatNotes: '' });
	expect(result?.segments[0]).not.toHaveProperty('notes');
	expect(result).toEqual({
		...file,
		segments: [{ ...active, notes: undefined, beats: [{ at: 0.7, dur: 100 }, { at: 1 }] }, file.segments[1]]
	});
	expect(active.notes).toBe('본문');
	expect(readNoteFile(file, 'elsewhere')).toBeNull();
});

it.each([
	headers(written), headers(original, '0'), { ...headers(original), 'x-deck-held': 'live' }
])('원문이 다르거나 읽기 전용·잠금 상태면 본문을 받거나 저장하지 않는다', async (head) => {
	const fetch = vi.fn(async () => new Response(null, { headers: head }));
	vi.stubGlobal('fetch', fetch);
	const ready = vi.fn();
	const stop = noteStore(window, setup())?.start(ready);
	await Promise.resolve();
	expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/decks/one', expect.objectContaining({ method: 'HEAD' }));
	expect(ready).not.toHaveBeenCalled();
	stop?.();
});

it('실험 주소에서 원문의 태그를 대조하고, 쓰기 직전 바뀌었으면 재시도해도 최신 원문에 덧쓰지 않는다', async () => {
	const fetch = vi.fn()
		.mockResolvedValueOnce(new Response(null, { headers: headers(original) }))
		.mockResolvedValueOnce(Response.json(file, { headers: headers(original) }))
		.mockResolvedValueOnce(new Response(null, { status: 412 }));
	vi.stubGlobal('fetch', fetch);
	const deck = setup('/w/draft' + path);
	const store = noteStore(window, deck);
	const target = deck.stops[1];
	if (!store || !target) throw new Error('실험의 노트를 열지 못했다');
	const start = Promise.withResolvers<void>();
	const ready = vi.fn(() => start.resolve());
	const stop = store.start(ready);
	await start.promise;
	for (let i = 0; i < 2; i++) expect(await store.save(target, { beatNotes: '초안' })).toContain('다른 곳');
	expect(fetch).toHaveBeenCalledTimes(3);
	expect(ready.mock.calls).toEqual([[true], [false]]);
	expect(fetch).toHaveBeenNthCalledWith(3, '/api/w/draft/decks/one', expect.objectContaining({
		method: 'PUT', headers: expect.objectContaining({ 'if-match': original })
	}));
	stop();
});

it('이 세션이 저장한 태그와 노트 외 입력까지 일치할 때만 새 판과 이을 수 있다', async () => {
	vi.stubGlobal('fetch', vi.fn()
		.mockResolvedValueOnce(new Response(null, { headers: headers(original) }))
		.mockResolvedValueOnce(Response.json(file, { headers: headers(original) }))
		.mockResolvedValueOnce(new Response(null, { status: 204, headers: headers(written) })));
	const deck = setup();
	const store = noteStore(window, deck);
	const target = deck.stops[1];
	if (!store || !target) throw new Error('노트를 열지 못했다');
	const start = Promise.withResolvers<void>();
	const stop = store.start(() => start.resolve());
	await start.promise;
	const list = { tag: written, screen, input: second };
	expect(store.reviewInput(first)).toBe(false);
	expect(store.saved(list)).toBe(false);
	expect(await store.save(target, { notes: '새 노트' })).toBeNull();
	expect(store.reviewInput(first)).toBe(true);
	// 저장 응답만 기억하고 새 입력을 아직 확인하지 못한 창은 목록 지연을 단정할 수 없다.
	expect(noteStore(window, setup(path, written, second))?.reviewInput(first)).toBe(false);
	expect(store.saved({ ...list, screen: 'f'.repeat(64) })).toBe(false);
	expect(store.saved({ ...list, tag: original })).toBe(false);
	expect(store.matches(second)).toBe(false);
	expect(store.saved(list)).toBe(true);
	expect(store.matches(second)).toBe(true);
	stop();
	expect(noteStore(window, setup(path, written, second))?.matches(first)).toBe(true);
	expect(noteStore(window, setup(path, written, second))?.reviewInput(first)).toBe(true);
	expect(noteStore(window, setup(path, written, '3'.repeat(64)))?.reviewInput(first)).toBe(false);
	expect(noteStore(window, setup(path, original, second))?.reviewInput(first)).toBe(false);
	expect(noteStore(window, setup(path, original, second))?.matches(first)).toBe(false);
});

const version = (tag: string, comparison: string, input?: string, signature = screen) => new Response(null, {
	headers: {
		'x-presenter-tag': tag, 'x-presenter-screen': signature, 'x-presenter-comparison': comparison,
		...(input && { 'x-presenter-input': input })
	}
});

async function writing(base = path) {
	const deck = setup(base);
	const store = noteStore(window, deck);
	const target = deck.stops[0];
	if (!store || !target) throw new Error('노트를 열지 못했다');
	const started = Promise.withResolvers<void>();
	const ready = vi.fn(() => started.resolve());
	const stop = store.start(ready);
	await started.promise;
	return { store, ready, stop, save: () => store.save(target, { notes: '고친 노트' }) };
}

const requests = () => vi.fn()
	.mockResolvedValueOnce(new Response(null, { headers: headers(original) }))
	.mockResolvedValueOnce(Response.json(file, { headers: headers(original) }))
	.mockResolvedValueOnce(new Response(null, { status: 204, headers: headers(written) }));

it('저장 뒤 목록이 오기 전에 또 저장해도 직접 대조한 중간 판과 새 세션을 기억한다', async () => {
	const next = '"' + '3'.repeat(64) + '"';
	const third = '4'.repeat(64);
	const oldPicture = '6'.repeat(64);
	const newPicture = '7'.repeat(64);
	const pending = Promise.withResolvers<Response>();
	vi.stubGlobal('fetch', requests()
		.mockReturnValueOnce(pending.promise)
		.mockResolvedValueOnce(Response.json(file, { headers: headers(written) }))
		.mockResolvedValueOnce(new Response(null, { status: 204, headers: headers(next) }))
		.mockResolvedValueOnce(version(next, newPicture, third)));
	const v = await writing();
	expect(v.store.reviewTag()).toBe(original);
	const switchTo = (n: string) => window.history.replaceState(null, '', '#presenter&s=' + n.repeat(32));
	switchTo('2');
	const saving = v.save();
	expect(v.store.reviewTag()).toBeUndefined();
	const picture = v.store.comparison();
	pending.resolve(version(written, oldPicture, second));
	expect(await saving).toBeNull();
	expect(v.store.reviewTag()).toBe(written);
	expect(await picture).toBe(oldPicture);
	expect(v.store.matches(second)).toBe(true);
	const restore = (tag: string, input: string, session: string) => {
		const deck = setup(path, tag, input);
		switchTo(session);
		return noteStore(window, deck);
	};
	expect(restore(written, second, '1')?.matches(first)).toBe(false);
	expect(restore(written, second, '2')?.matches(first)).toBe(true);
	expect(restore(written, second, '2')?.reviewInput(first)).toBe(true);
	expect(await v.save()).toBeNull();
	expect(v.store.saved({ tag: written, screen, input: second, comparison: oldPicture })).toBe(false);
	expect(v.store.reviewTag()).toBe(next);
	expect(await v.store.comparison()).toBe(newPicture);
	switchTo('3');
	v.store.linked?.();
	expect(v.store.reviewInput(second)).toBe(false);
	const linked = restore(next, third, '3');
	expect(linked?.matches(second)).toBe(true);
	expect(linked?.reviewInput(second)).toBe(false);
	v.stop();
});

it('실험 저장 직후 대조가 끊기면 다음 그림을 받을 때 저장은 건너뛰고 판만 확인한다', async () => {
	const comparison = '8'.repeat(64);
	const fetch = requests()
		.mockRejectedValueOnce(new Error('끊김'))
		.mockResolvedValueOnce(version(written, comparison));
	vi.stubGlobal('fetch', fetch);
	const v = await writing('/w/draft' + path);
	expect(await v.save()).toBeNull();
	expect(await v.store.comparison()).toBe(comparison);
	expect(fetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
		['/api/w/draft/decks/one', 'HEAD'], ['/api/w/draft/decks/one', undefined], ['/api/w/draft/decks/one', 'PUT'],
		['/w/draft/decks/one/presenter', 'HEAD'], ['/w/draft/decks/one/presenter', 'HEAD']
	]);
	v.stop();
});

it.each([version(original, screen, second), version(written, screen, second, first)])(
	'저장 직후 원문 태그나 화면이 바뀌면 그림과 입력 판을 받지 않고 새 편집도 막는다', async (changed) => {
		vi.stubGlobal('fetch', requests().mockResolvedValueOnce(changed));
		const v = await writing();
		expect(await v.save()).toBeNull();
		expect(await v.store.comparison()).toBeUndefined();
		expect(v.store.reviewTag()).toBeUndefined();
		expect(v.store.matches(second)).toBe(false);
		expect(v.ready.mock.calls).toEqual([[true], [false]]);
		v.stop();
	}
);
