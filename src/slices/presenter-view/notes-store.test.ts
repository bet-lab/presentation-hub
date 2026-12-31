import { afterEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { changeNotes, noteStore } from './notes-store.client.ts';
import { readNoteFile } from './notes.wire.ts';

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
const setup = (base = path, tag = original, input = first, token = '1') => {
	window.history.replaceState(null, '', base + '/presenter#presenter&s=' + token.repeat(32));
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

it('허브가 검사를 끝내지 못했으면 까닭을 보이고 같은 원문에 다시 저장한다. 까닭을 읽지 못해도 저장하지 않았다고 알린다', async () => {
	const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
	const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { headers: headers(original) }));
	for (const answer of [Response.json({ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }, { status: 424 }),
		new Response('{', { status: 424 }), new Response(null, { status: 204, headers: headers(written) })]) {
		fetch.mockResolvedValueOnce(Response.json(file, { headers: headers(original) })).mockResolvedValueOnce(answer);
	}
	vi.stubGlobal('fetch', fetch);
	const deck = setup();
	const store = noteStore(window, deck);
	const target = deck.stops[1];
	if (!store || !target) throw new Error('노트를 열지 못했다');
	const start = Promise.withResolvers<void>();
	const stop = store.start(() => start.resolve());
	await start.promise;
	expect(await store.save(target, { notes: '새 노트' })).toBe('저장하지 않았습니다. ' + reason);
	expect(await store.save(target, { notes: '새 노트' })).toBe('검사를 마치지 못해 저장하지 않았습니다. 잠시 뒤 다시 시도하세요.');
	expect(await store.save(target, { notes: '새 노트' })).toBeNull();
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

async function writing(deck = setup()) {
	const store = noteStore(window, deck);
	const target = deck.stops[0];
	if (!store || !target) throw new Error('노트를 열지 못했다');
	const started = Promise.withResolvers<void>();
	const ready = vi.fn(() => started.resolve());
	const stop = store.start(ready);
	await started.promise;
	return { store, ready, stop, save: (notes = '고친 노트') => store.save(target, { notes }) };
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
	const restore = (tag: string, input: string, session: string) => noteStore(window, setup(path, tag, input, session));
	expect(restore(written, second, '1')?.matches(first)).toBe(false);
	expect(restore(written, second, '2')?.matches(first)).toBe(true);
	expect(restore(written, second, '2')?.reviewInput(first)).toBe(true);
	expect(await v.save()).toBeNull();
	expect(v.store.saved({ tag: written, screen, input: second, comparison: oldPicture })).toBe(false);
	expect(v.store.reviewTag()).toBe(next);
	expect(await v.store.comparison()).toBe(newPicture);
	expect(restore(next, third, '2')?.reviewInput(first)).toBe(true);
	expect(restore(next, third, '2')?.reviewInput(second)).toBe(true);
	expect(restore(next, second, '2')?.reviewInput(first)).toBe(false);
	switchTo('3');
	v.store.linked?.();
	expect(v.store.reviewInput(second)).toBe(false);
	const linked = restore(next, third, '3');
	expect(linked?.matches(second)).toBe(true);
	expect(linked?.reviewInput(second)).toBe(false);
	v.stop();
});

it.each(['이어받기', '다시 열기', '목록으로 확인', '구형 기록'])('%s 후 직접 확인한 앞 판만 새 세션의 저장 이력으로 남긴다', async (how) => {
	const next = '"' + '3'.repeat(64) + '"';
	const third = '4'.repeat(64);
	const fetch = requests().mockResolvedValueOnce(version(written, screen, second));
	vi.stubGlobal('fetch', fetch);
	let view = await writing();
	expect(await view.save()).toBeNull();
	window.history.replaceState(null, '', '#presenter&s=' + '2'.repeat(32));
	view.store.linked?.();
	if (how === '구형 기록') {
		window.localStorage.setItem('ph-presenter:note-save:' + path, ['2'.repeat(32), screen, original, written, first, second].join('|'));
	}
	if (how === '다시 열기' || how === '구형 기록') {
		view.stop();
		fetch.mockResolvedValueOnce(new Response(null, { headers: headers(written) }));
		view = await writing(setup(path, written, second, '2'));
	}
	if (how === '목록으로 확인') expect(view.store.saved({ tag: written, screen, input: second })).toBe(true);
	expect(view.store.matches(first)).toBe(true);
	expect(view.store.reviewInput(first)).toBe(false);
	expect(view.store.reviewInput(second)).toBe(false);
	fetch.mockResolvedValueOnce(Response.json(file, { headers: headers(written) }))
		.mockResolvedValueOnce(new Response(null, { status: 204, headers: headers(next) }))
		.mockResolvedValueOnce(version(next, screen, third));
	expect(await view.save('다음 노트')).toBeNull();
	view.stop();
	for (const store of [view.store, noteStore(window, setup(path, next, third, '2'))]) {
		expect(store?.matches(first)).toBe(true);
		expect(store?.reviewInput(first)).toBe(false);
		expect(store?.reviewInput(second)).toBe(how !== '이어받기');
	}
});

it('원래 태그로 돌아와도 저장 직후 판 확인이 끊기면 새 창에서 앞 판을 복원하지 않는다', async () => {
	vi.stubGlobal('fetch', requests().mockResolvedValueOnce(version(written, screen, second))
		.mockResolvedValueOnce(Response.json(file, { headers: headers(written) }))
		.mockResolvedValueOnce(new Response(null, { status: 204, headers: headers(original) }))
		.mockRejectedValueOnce(new Error('끊김')));
	const view = await writing();
	expect(await view.save()).toBeNull();
	expect(await view.save('본문')).toBeNull();
	expect(view.store.reviewInput(second)).toBe(true);
	expect(noteStore(window, setup())?.reviewInput(second)).toBe(false);
	expect(view.store.saved({ tag: original, screen, input: first })).toBe(true);
	expect(noteStore(window, setup())?.reviewInput(second)).toBe(true);
	view.stop();
});

it('실험 저장 직후 대조가 끊기면 다음 그림을 받을 때 저장은 건너뛰고 판만 확인한다', async () => {
	const comparison = '8'.repeat(64);
	const fetch = requests()
		.mockRejectedValueOnce(new Error('끊김'))
		.mockResolvedValueOnce(version(written, comparison));
	vi.stubGlobal('fetch', fetch);
	const v = await writing(setup('/w/draft' + path));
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

it('발표 구성에서 순번이 바뀐 원본의 멈춤점만 고치고 순번과 id가 맞지 않으면 거절한다', () => {
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', title: '제목', canvas: { w: 1280, h: 720 }, tag: original, screen,
		stops: [
			{ segment: 0, beat: 0, notes: '다른 장', beatNotes: null, anchor: { id: 'other', progress: 0 } },
			{ segment: 1, beat: 0, notes: '본문', beatNotes: null, anchor: { id: 'opening', progress: 0 } },
			{ segment: 1, beat: 1, notes: '본문', beatNotes: '멈춤점', anchor: { id: 'opening', progress: 0.7 } }
		], frame: path + '/card?run=short&input=' + first
	}), window.location.href);
	if (!(deck instanceof PresenterDeck)) throw new Error('발표 구성');
	const plain = readNoteFile(file, 'one');
	const run = readNoteFile(file, 'one', deck.stops);
	if (!run || !plain) throw new Error('원문');
	const change = { beatNotes: '수정' };
	expect(changeNotes(plain, deck.stops[2], change)).toBeNull();
	const next = changeNotes(run, deck.stops[2], change);
	expect(next?.segments).toEqual([{ ...active, beats: [{ ...active.beats[0], notes: '수정' }, { at: 1 }] }, file.segments[1]]);
	expect(JSON.stringify(run)).toEqual(JSON.stringify(file));
});
