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

it.each([headers(written), headers(original, '0')])('원문이 다르거나 읽기 전용이면 본문을 받거나 저장하지 않는다', async (head) => {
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
		.mockResolvedValueOnce(new Response(null, { status: 412 }))
		.mockResolvedValueOnce(Response.json(file, { headers: headers(written) }));
	vi.stubGlobal('fetch', fetch);
	const deck = setup('/w/draft' + path);
	const store = noteStore(window, deck);
	const target = deck.stops[1];
	if (!store || !target) throw new Error('실험의 노트를 열지 못했다');
	const start = Promise.withResolvers<void>();
	const stop = store.start(start.resolve);
	await start.promise;
	for (let i = 0; i < 2; i++) expect(await store.save(target, { beatNotes: '초안' })).toContain('다른 곳');
	expect(fetch).toHaveBeenCalledTimes(4);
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
	const stop = store.start(start.resolve);
	await start.promise;
	const list = { tag: written, screen, input: second };
	expect(store.saved(list)).toBe(false);
	expect(await store.save(target, { notes: '새 노트' })).toBeNull();
	expect(store.saved({ ...list, screen: 'f'.repeat(64) })).toBe(false);
	expect(store.saved({ ...list, tag: original })).toBe(false);
	expect(store.matches(second)).toBe(false);
	expect(store.saved(list)).toBe(true);
	expect(store.matches(second)).toBe(true);
	stop();
	expect(noteStore(window, setup(path, written, second))?.matches(first)).toBe(true);
	expect(noteStore(window, setup(path, original, second))?.matches(first)).toBe(false);
});
