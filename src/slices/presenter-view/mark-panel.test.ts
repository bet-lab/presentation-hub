import { afterEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { createMarkPanel } from './mark-panel.client.ts';
import { markScope, markTarget, openMarks } from './marks.client.ts';
import { reviewStore } from './review-store.client.ts';

let stop: (() => void) | undefined;
afterEach(() => {
	stop?.();
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	localStorage.clear();
});

function open(memo = '원문') {
	const spot = { id: 'start', progress: 0 };
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', title: '덱', canvas: { w: 1280, h: 720 },
		stops: [{ segment: 0, beat: 0, notes: null, beatNotes: null, anchor: spot }],
		frame: '/w/test/decks/talk/card?copy=' + 'a'.repeat(64),
		pictures: '/w/test/decks/talk/thumbnails/{at}?comparison=' + 'b'.repeat(64) + '&generation=123'
	}), 'https://hub.test');
	if (!(deck instanceof PresenterDeck)) throw new Error('발표 사본을 열지 못했다.');
	const scope = markScope(deck);
	if (!scope) throw new Error('판이 없다.');
	const book = openMarks(window, scope);
	const store = reviewStore(window, deck, book, undefined);
	const nav = document.createElement('nav');
	nav.append(Object.assign(document.createElement('div'), { className: 'ph-presenter-strip' }));
	document.body.append(nav);
	const panel = createMarkPanel({ nav, stops: [], layout: { work: nav } }, deck, book,
		(place) => ({ place, elapsedMs: 1000 }), store);
	stop = panel.stop;
	const dialog = nav.querySelector('dialog');
	if (!dialog) throw new Error('기록 창이 없다.');
	dialog.showModal = () => { dialog.open = true; };
	dialog.close = () => { dialog.open = false; };
	panel.draw(markTarget(deck, { run: 'first', at: 0, spot }));
	const click = (name: string) => {
		const button = [...nav.querySelectorAll('button')].find((el) =>
			name === '기록' ? el.textContent?.startsWith('기록 ') : el.textContent === name);
		if (!button || button.disabled) throw new Error('사용할 수 없는 단추 ' + name);
		button.click();
	};
	const fill = (text: string) => {
		const field = dialog.querySelector('textarea');
		if (!field) throw new Error('메모 입력 칸이 없다.');
		const before = field.value;
		field.value = text;
		field.dispatchEvent(new Event('input'));
		return before;
	};
	panel.write();
	fill(memo);
	click('저장');
	const [item] = book.list();
	const note = 'ph-presenter:review:1:' + JSON.stringify([false, 'test', 'talk', item.id]);
	const request = 'ph-presenter:mark-request:1:/w/test/decks/talk:' + item.id;
	return { panel, book, store, item, dialog, fill, click, note, request };
}

function locks(available: boolean) {
	const request = vi.fn((name: string, options: LockOptions, run: (lock: Lock | null) => unknown) =>
		run(available && options.ifAvailable ? { name, mode: 'exclusive' } : null));
	vi.stubGlobal('navigator', { locks: { request } });
	return request;
}

const id = '9cb8e38c-af72-48f9-8b24-062821914c20';
it('표시 기록에서 구간을 밝히고 삭제 대상과 경고, 메모를 구분하며 취소에 먼저 초점을 둔다', () => {
	const { book, item, request, click, dialog } = open('긴 메모\n'.repeat(100));
	localStorage.setItem(request, id);
	click('기록');
	const entries = [...dialog.querySelectorAll('.ph-mark-context span')].map((part) => part.textContent);
	expect(entries).toEqual(['00:01', expect.any(String), '구간 start']);
	const body = dialog.querySelector('.ph-mark-body');
	if (!body) throw new Error('기록 본문이 없다.');
	body.scrollTop = 600;
	window.dispatchEvent(new StorageEvent('storage', { key: request }));
	expect(body.scrollTop).toBe(600);
	click('삭제');
	expect(body.scrollTop).toBe(0);
	expect(dialog.querySelector('.ph-mark-meta')?.textContent).toBe('슬라이드 1 · 장면 1 · 수정 요청 보냄');
	expect(dialog.querySelector('.ph-mark-warning')?.textContent).toContain('되돌릴 수 없습니다.');
	expect(dialog.querySelector('.ph-mark-memo')?.textContent).toBe(item.memo);
	expect(document.activeElement?.textContent).toBe('취소');
	click('취소');
	expect(book.list()).toEqual([item]);
	expect(localStorage.getItem(request)).toBe(id);
});

it('삭제 본문이 넘칠 때만 탭으로 접근한다. 창 크기를 바꾸거나 목록과 입력으로 돌아가면 다시 판단한다', () => {
	let resize = () => {};
	const disconnect = vi.fn();
	vi.stubGlobal('ResizeObserver', class {
		constructor(measure: () => void) { resize = measure; }
		observe() {}
		disconnect = disconnect;
	});
	const { click, request, dialog, panel } = open('긴 메모\n'.repeat(48));
	localStorage.setItem(request, id);
	const body = dialog.querySelector<HTMLElement>('.ph-mark-body');
	if (!body) throw new Error('기록 본문이 없다.');
	let height = 200;
	Object.defineProperties(body, {
		scrollHeight: { value: 900 },
		clientHeight: { get: () => height }
	});
	click('기록');
	expect(body.hasAttribute('tabindex')).toBe(false);
	click('삭제');
	expect(document.activeElement?.textContent).toBe('취소');
	expect(body.tabIndex).toBe(0);
	height = 900;
	resize();
	expect(body.hasAttribute('tabindex')).toBe(false);
	height = 300;
	resize();
	body.focus();
	expect(document.activeElement).toBe(body);
	click('취소');
	resize();
	expect(body.hasAttribute('tabindex')).toBe(false);
	click('닫기');
	panel.write();
	resize();
	expect(body.hasAttribute('tabindex')).toBe(false);
	panel.stop();
	stop = undefined;
	expect(disconnect).toHaveBeenCalledOnce();
});

it.each([
	['note', 'added', '노트에 추가함'], ['note', 'adding', '노트 저장 중'],
	['request', id, '수정 요청 보냄'], ['request', 'pending', '요청 전송 중'],
	['request', '"' + 'c'.repeat(64) + '"', '요청 전송 중']
] as const)('사본에서 %s 기록이 %s이면 취소한 초안과 분리해 같은 자리에 새 메모를 쓴다', (field, value, label) => {
	const view = open();
	const { panel, book, item, fill, click, dialog } = view;
	panel.write();
	expect(fill('쓰다 만 글')).toBe('원문');
	click('취소');
	click('기록');
	localStorage.setItem(view[field], value);
	window.dispatchEvent(new StorageEvent('storage', { key: view[field] }));
	expect(dialog.textContent).toContain(label);
	expect(dialog.textContent).not.toContain('편집');
	click('닫기');
	panel.write();
	expect(fill('새 생각')).toBe('');
	click('저장');
	expect(book.list()).toContainEqual(item);
	expect(book.list()).toContainEqual(expect.objectContaining({ memo: '새 생각', id: expect.not.stringMatching(item.id) }));
});

it('다른 창에서 보낸 글은 열어 둔 편집과 이전 삭제 확인으로 바꿀 수 없고, 새 확인을 거쳐 이 기기에서만 지운다', async () => {
	locks(true);
	const { store, item, request, note, book, panel, dialog, click, fill } = open();
	panel.write();
	fill('편집 중');
	localStorage.setItem(request, id);
	localStorage.setItem(note + ':status', 'doing');
	store.confirm(item, true);
	click('저장');
	await vi.waitFor(() => expect(dialog.querySelector('[role=alert]')?.textContent).toContain('수정 요청 보냄'));
	expect(dialog.querySelector('textarea')?.value).toBe('편집 중');
	expect(await store.remove(item, null)).toBeFalsy();
	expect(book.list()).toEqual([item]);
	click('취소');
	click('기록');
	click('삭제');
	expect(dialog.textContent).toContain('공동 요청과 답변은 그대로');
	click('이 기기에서 삭제');
	await vi.waitFor(() => expect(book.list()).toEqual([]));
	expect(localStorage.length).toBe(0);
});

it('같은 표시를 반영하는 잠금이 있으면 편집과 삭제를 보류하며 잠금이 없는 환경에서는 개인 메모를 편집한다', async () => {
	const { store, item, book, note } = open();
	const request = locks(false);
	expect(await store.edit(item, '')).toBeNull();
	expect(await store.remove(item, null)).toBeFalsy();
	expect(request).toHaveBeenCalledWith(note, { ifAvailable: true }, expect.any(Function));
	expect(book.list()).toEqual([item]);
	vi.stubGlobal('navigator', {});
	expect(await store.edit(item, '수정')).toEqual({ ...item, memo: '수정' });
});

it.each([['note', 'adding', '편집기에서 노트를 확인'], ['request', 'pending', '공동 요청 목록을 확인']] as const)(
	'결과를 모르는 %s 기록은 반영을 마친 뒤에만 별도 경고를 읽고 이 기기에서 지울 수 있다', async (field, value, warning) => {
		const view = open();
		const { item, store, book, click, dialog } = view;
		localStorage.setItem(view[field], value);
		vi.stubGlobal('navigator', {});
		expect(await store.remove(item, store.record(item))).toBeFalsy();
		locks(false);
		click('기록');
		click('삭제');
		expect(dialog.textContent).toContain(warning);
		click('이 기기에서 삭제');
		await vi.waitFor(() => expect(dialog.textContent).toContain('지우지 못했습니다'));
		expect(book.list()).toEqual([item]);
		locks(true);
		expect(await store.edit(item, '덮어쓰기')).toBeNull();
		click('삭제');
		click('이 기기에서 삭제');
		await vi.waitFor(() => expect(book.list()).toEqual([]));
		expect(localStorage.length).toBe(0);
	});
