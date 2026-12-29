import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { markRequests } from './mark-request.client.ts';
import { markScope, openMarks, type MarkBook } from './marks.client.ts';
import type { Mark } from './marks.wire.ts';
import { FORGETFUL } from './memory.client.ts';
import { noteStore } from './notes-store.client.ts';
import { createNotes, type Notes } from './notes.client.ts';
import { createLiveReview } from './review-live.client.ts';
import { reviewStore } from './review-store.client.ts';
import { createReview, groupedMarks } from './review.client.ts';

const original = window.location.href;
const input = 'a'.repeat(64);
const tag = '"' + 'b'.repeat(64) + '"';
const screen = 'c'.repeat(64);
const comparison = 'd'.repeat(64);
const generation = '1234567890abcdef';
const segmentId = 'first + 둘';
const target = { at: 1, segment: 0, segmentId, beat: 1, progress: 0.5 };
const mark: Mark = {
	id: '0'.repeat(32), deck: 'demo', workspace: null, revision: input, baked: false, run: 'a', createdAt: 123,
	elapsedMs: 8000, clockWaiting: false, target, from: null, memo: '새 대사'
};
const old = '첫 줄\r\n둘째 줄  ';
const file = { v: 1, id: 'demo', segments: [{ id: segmentId, notes: '공통', beats: [{ at: 0.5, notes: old }] }] };
const writes: RequestInit[] = [];
let notes: Notes;
let book: MarkBook;

beforeEach(() => {
	const turns = new Map<string, Promise<unknown>>();
	const request = (key: string, run: () => Promise<unknown>) => {
		const next = (turns.get(key) ?? Promise.resolve()).then(run);
		turns.set(key, next);
		return next;
	};
	vi.stubGlobal('navigator', { locks: { request } });
	writes.length = 0;
});
afterEach(() => {
	notes?.stop();
	book?.close();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	window.localStorage.clear();
	window.history.replaceState(null, '', original);
});

async function start(opts: { workspace?: string; signature?: string; beforePut?: () => void; response?: number } = {}) {
	const workspace = opts.workspace ?? null;
	const base = (workspace ? '/w/' + workspace : '') + '/decks/demo';
	window.history.replaceState(null, '', base + '/presenter');
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', canvas: { w: 1280, h: 720 }, title: '덱', tag, screen,
		stops: [0, 1].map((beat) => ({ segment: 0, beat, notes: '공통', beatNotes: beat ? old : null, anchor: { id: segmentId, progress: beat / 2 } })),
		frame: base + '/card' + (workspace ? '' : '?input=' + input),
		pictures: base + '/thumbnails/{at}?comparison=' + comparison + '&generation=' + generation
	}), window.location.href);
	if (!(deck instanceof PresenterDeck)) throw new Error('덱을 열지 못했다.');
	const scope = markScope(deck);
	if (!scope) throw new Error('발표 문서의 판이 없다.');
	book = openMarks(window, scope);
	const item = { ...mark, ...scope };
	book.save(item);
	let files = 0;
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		if (init.method === 'PUT' || init.method === 'POST') {
			writes.push(init);
			if (!opts.response) throw new Error('연결 끊김');
			return new Response(null, { status: opts.response, headers: { etag: '"' + 'f'.repeat(64) + '"' } });
		}
		if (url === '/api' + base) {
			if (!init.method && ++files === 2) opts.beforePut?.();
			return Response.json(file, { headers: { etag: tag, 'x-deck-writable': '1' } });
		}
		if (url === base + '/presenter') return new Response(null, { headers: {
			'x-presenter-tag': tag, 'x-presenter-comparison': comparison, 'x-presenter-screen': opts.signature ?? screen,
			...(!workspace && { 'x-presenter-input': input })
		} });
		if (url.startsWith(base + '/stops?')) return Response.json({ generation, input: comparison, stops: 2 });
		if (url === '/decks.json') return Response.json({ revision: '1', decks: [{ id: 'demo', bake: { input } }] });
		throw new Error('예상 밖의 요청');
	});
	notes = createNotes(document, FORGETFUL, noteStore(window, deck));
	notes.linked(true);
	await Promise.resolve();
	const draft = notes.preview?.(deck.stops[1], item.memo);
	if (!draft || typeof draft === 'string') throw new Error('초안을 열지 못했다.');
	const store = reviewStore(window, deck, book, markRequests(window, deck));
	return { deck, draft, item, store, add: () => store.commit(item, draft, () => true) };
}

it('회차는 처음 표시한 순서로 세고 같은 판의 같은 장면만 합친다', () => {
	const next = { ...mark, run: 'b', from: target };
	const another = { ...mark, target: { ...mark.target, beat: 2 } };
	const { runs, groups } = groupedMarks([next, another, { ...mark, revision: 'old' }, mark]);
	expect([...runs]).toEqual([['a', 1], ['b', 2]]);
	expect([...groups.values()].map((items) => items.length)).toEqual([2, 1, 1]);
	expect([...groups.values()][0]).toEqual([next, mark]);
});

it('허브에서는 메모를 노트나 요청으로 미리 보고 취소할 수 있다', async () => {
	const { deck, store } = await start();
	const panel = document.createElement('div');
	const review = createReview(panel, deck, {
		book, notes, current: () => true, edit: vi.fn(),
		live: (parts) => createLiveReview(parts, store.requests)
	}, () => null, vi.fn());
	if (!review) throw new Error('모아 보기를 열지 못했다.');
	const button = (name: string) => [...panel.querySelectorAll('button')].find((el) => el.textContent === name);
	try {
		review.draw();
		review.open();
		const editor = button('편집기 열기 ↗');
		expect(editor?.title).toBe('편집기에서 새 탭으로 열기');
		expect(editor?.querySelector('[aria-hidden=true]')?.textContent?.trim()).toBe('↗');
		for (const [action, submit] of [['노트에 추가', '추가 저장'], ['수정 요청', '요청 보내기']]) {
			button(action)?.click();
			expect(button(submit)).toBeDefined();
			expect(panel.querySelector('.ph-review-body h3')).not.toBeNull();
			expect(panel.querySelector('.ph-review-body strong')?.textContent).toBe('슬라이드 1 · 장면 2');
			expect(panel.querySelector('.ph-review-body .ph-mark-meta')?.textContent).toContain('라이브 · 열린 판 · 덱 demo · 구간 ' + segmentId);
			expect(review.cancel()).toBe(true);
		}
		expect(writes).toHaveLength(0);
	} finally {
		review.stop();
	}
});

it('자동 저장 전 편집기 열기는 안내만 하고, 다시 연습은 같은 작업 사본의 장면으로 이동한다', async () => {
	const { deck, store, item } = await start({ workspace: 'draft' });
	const requests = store.requests;
	if (!requests) throw new Error('실험을 열지 못했다.');
	const editor = vi.spyOn(requests, 'editor').mockResolvedValue({ state: 'uncommitted' });
	const scene = vi.spyOn(requests, 'current').mockResolvedValue(true);
	const popup = vi.spyOn(window, 'open').mockReturnValue(null);
	const rehearse = vi.fn();
	const panel = document.createElement('div');
	const review = createReview(panel, deck, {
		book, notes, current: () => true, edit: vi.fn(),
		live: (parts) => createLiveReview(parts, requests)
	}, () => null, rehearse);
	if (!review) throw new Error('모아 보기를 열지 못했다.');
	const button = (name: string) => [...panel.querySelectorAll('button')].find((el) => el.textContent === name);
	const frame = document.createElement('iframe');
	document.body.append(panel);
	try {
		book.save({ ...item, id: '1'.repeat(32), createdAt: item.createdAt - 1, target: { ...target, at: 0, beat: 0, progress: 0 } });
		review.draw();
		review.open();
		const notice = panel.querySelector('.ph-review-notice');
		const inline = panel.querySelector('.ph-review-editor-notice');
		const open = () => button('편집기 열기 ↗');
		expect(open()?.parentElement?.nextElementSibling).toBe(inline);
		expect(inline?.getAttribute('aria-live')).toBe('polite');
		open()?.focus();
		open()?.click();
		expect(inline?.textContent).toContain('확인하고 있습니다.');
		window.dispatchEvent(new Event('pageshow'));
		expect(document.activeElement).toBe(open());
		await Promise.resolve();
		expect(inline?.textContent).toContain('자동 저장이 끝나면 다시 열어 주세요.');
		expect(notice?.textContent).toBe('');
		expect(document.activeElement).toBe(open());
		expect(rehearse).not.toHaveBeenCalled();
		expect(popup).not.toHaveBeenCalled();

		editor.mockResolvedValueOnce(null);
		open()?.click();
		await Promise.resolve();
		expect(notice?.textContent).toContain('열린 판과 장면을 확인할 수 없습니다.');
		expect(inline?.textContent).toBe('');

		const destination = '/w/draft/decks/demo/edit?segment=first+%2B+%EB%91%98&beat=1';
		editor.mockResolvedValueOnce(destination).mockResolvedValueOnce(destination);
		open()?.click();
		await Promise.resolve();
		expect(inline?.textContent).toContain('팝업을 허용한 뒤 다시 시도하세요.');
		// jsdom에서 해시만 다른 주소로 이동하면 URL과 방문 기록을 확인할 수 있다.
		frame.src = destination + '#before';
		document.body.append(frame);
		const tab = frame.contentWindow;
		if (!tab) throw new Error('팝업을 대신할 창을 열지 못했다.');
		tab.opener = window;
		popup.mockReturnValueOnce(tab);
		open()?.click();
		await Promise.resolve();
		expect(tab.location.href).toBe(new URL(destination, window.location.href).href);
		expect(tab.history.length).toBe(1);
		expect(tab.opener).toBeNull();
		expect(inline?.textContent).toBe('');

		open()?.click();
		await Promise.resolve();
		expect(inline?.textContent).toContain('자동 저장이 끝나면 다시 열어 주세요.');
		button('슬라이드 1 · 장면 1표시 1개')?.click();
		expect(inline?.textContent).toBe('');
		open()?.click();
		button('슬라이드 1 · 장면 2표시 1개')?.click();
		await Promise.resolve();
		expect(inline?.textContent).toBe('');

		open()?.click();
		await Promise.resolve();
		review.close();
		review.open();
		expect(inline?.textContent).toBe('');
		button('여기서 다시 연습')?.click();
		await Promise.resolve();
		expect(scene).toHaveBeenCalledTimes(1);
		expect(rehearse).toHaveBeenCalledWith(1);
		expect(writes).toHaveLength(0);
	} finally {
		review.stop();
		frame.remove();
		panel.remove();
	}
});

it('다른 창의 저장 알림 때 연결된 같은 장면의 다시 연습 단추에만 초점을 돌린다', async () => {
	const { deck, store, item } = await start({ workspace: 'draft' });
	let linked = true;
	const panel = document.createElement('div');
	const outside = document.createElement('button');
	const review = createReview(panel, deck, {
		book, notes, current: () => linked, edit: vi.fn(),
		live: (parts) => createLiveReview(parts, store.requests)
	}, () => null, vi.fn());
	if (!review) throw new Error('모아 보기를 열지 못했다.');
	const other = openMarks(window, book.scope);
	/** 저장에 따라 교체되는 단추를 현재 화면에서 찾는다. */
	const again = () => {
		const control = [...panel.querySelectorAll('button')].find((button) => button.textContent === '여기서 다시 연습');
		if (!control) throw new Error('다시 연습 단추가 없다.');
		return control;
	};
	document.body.append(panel, outside);
	try {
		other.save({ ...item, id: '1'.repeat(32), createdAt: item.createdAt - 1, target: { ...target, at: 0, beat: 0, progress: 0 } });
		window.dispatchEvent(new StorageEvent('storage'));
		review.draw();
		review.open();
		const before = again();
		before.focus();
		store.confirm(item, true);
		const focus = vi.spyOn(HTMLElement.prototype, 'focus');
		window.dispatchEvent(new StorageEvent('storage'));
		expect(again()).not.toBe(before);
		expect(document.activeElement).toBe(again());
		expect(focus).toHaveBeenCalledWith({ preventScroll: true });
		expect(panel.querySelector('.ph-review-confirmed')?.getAttribute('aria-pressed')).toBe('true');

		outside.focus();
		window.dispatchEvent(new StorageEvent('storage'));
		expect(document.activeElement).toBe(outside);

		again().focus();
		linked = false;
		window.dispatchEvent(new StorageEvent('storage'));
		expect(document.activeElement).toBe(document.body);
		review.draw();
		expect(again().disabled).toBe(true);

		linked = true;
		review.draw();
		again().focus();
		other.remove(item);
		window.dispatchEvent(new StorageEvent('storage'));
		expect(panel.querySelector('.ph-review-group[aria-pressed=true]')?.textContent).toContain('장면 1');
		expect(document.activeElement).toBe(document.body);
	} finally {
		review.stop();
		other.close();
		panel.remove();
		outside.remove();
	}
});

it('노트 쓰기 확인이 늦어도 요청은 열어 두고 확인된 순간에 현재 목록의 추가 단추만 켠다', async () => {
	const { deck, store } = await start();
	notes.stop();
	let ready: (writable: boolean) => void = () => {};
	notes = createNotes(document, FORGETFUL, {
		start(listener) { ready = listener; return () => {}; },
		save: async () => null, matches: () => false
	});
	notes.linked(true);
	const panel = document.createElement('div');
	const review = createReview(panel, deck, {
		book, notes, current: () => true, edit: vi.fn(),
		live: (parts) => createLiveReview(parts, store.requests)
	}, () => null, vi.fn());
	if (!review) throw new Error('모아 보기를 열지 못했다.');
	const button = (name: string) => [...panel.querySelectorAll('button')].find((el) => el.textContent === name);
	try {
		review.draw();
		review.open();
		const first = button('노트에 추가');
		expect(first?.disabled).toBe(true);
		expect(button('수정 요청')?.disabled).toBe(false);
		review.close();
		review.open();
		const next = button('노트에 추가');
		ready(true);
		expect(first?.disabled).toBe(true);
		expect(next?.disabled).toBe(false);
		next?.click();
		expect(button('추가 저장')).toBeDefined();
		review.cancel();
		ready(false);
		expect(button('노트에 추가')?.disabled).toBe(true);
		expect(button('수정 요청')?.disabled).toBe(false);
		expect(writes).toHaveLength(0);
	} finally {
		review.stop();
	}
});

it('실험 주소에 구간 id와 장면 번호를 보존한다. 요청과 노트가 겹쳐도 멈춤점 노트에만 한 번 추가한다', async () => {
	const { store, add, draft, item, deck } = await start({ workspace: 'demo-work', response: 204 });
	expect(await store.requests?.editor(item)).toBe('/w/demo-work/decks/demo/edit?segment=first+%2B+%EB%91%98&beat=1');
	expect(draft.text).toBe(old + '\n\n새 대사');
	const other = reviewStore(window, deck, book, markRequests(window, deck));
	const [added] = await Promise.all([add(), other.commit(item, [], () => true)]);
	expect(added.state).toBe('added');
	expect(writes).toHaveLength(1);
	const changed = structuredClone(file);
	changed.segments[0].beats[0].notes = draft.text;
	expect(JSON.parse(String(writes[0].body))).toEqual(changed);
	expect(other.state(item)).toBe('added');
	expect(other.confirmed(item)).toBe(false);
});

it('노트 응답을 잃으면 새로 열어도 보류하고 두 번째 저장과 전송을 모두 막는다', async () => {
	const { add, item, deck } = await start();
	expect((await add()).state).toBe('adding');
	const other = reviewStore(window, deck, book, markRequests(window, deck));
	expect(other.state(item)).toBe('adding');
	await other.commit(item, [], () => true);
	await add();
	expect(writes).toHaveLength(1);
});

it('명시적으로 저장을 거절한 경우만 보류를 걷는다', async () => {
	const { add, item, store } = await start({ response: 403 });
	expect(await add()).toMatchObject({ state: 'error', message: expect.stringContaining('권한') });
	expect(store.state(item)).toBe('unsent');
});

it('화면 서명이 다르면 편집·추가 저장·전송을 시작할 수 없다', async () => {
	const { store, item, add } = await start({ signature: 'e'.repeat(64) });
	expect(await store.requests?.editor(item)).toBeNull();
	expect((await add()).state).toBe('stale');
	expect((await store.commit(item, [], () => true)).state).toBe('changed');
	expect(writes).toHaveLength(0);
});

it('저장 직전 다른 창이 메모를 고쳤으면 저장소 알림이 오지 않아도 쓰지 않는다', async () => {
	const { add } = await start({ beforePut() {
		const key = localStorage.key(0);
		if (key) localStorage.setItem(key, JSON.stringify({ ...mark, memo: '바꿈' }));
	} });
	expect((await add()).state).toBe('error');
	expect(writes).toHaveLength(0);
});

it('보류 기록을 쓸 수 없는 브라우저에서는 공유 원문을 건드리지 않는다', async () => {
	const { add } = await start();
	vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('공간 부족'); });
	expect((await add()).state).toBe('error');
	expect(writes).toHaveLength(0);
});
