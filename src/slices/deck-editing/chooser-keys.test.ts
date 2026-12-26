/** 고르기 화면의 키. 발표하듯 볼 때는 발표 화면의 키로 넘기고, 글을 쓰거나 단추를 누르는 키는 빼앗지 않는다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooserKey } from './chooser-keys.client.ts';

let done: string[] = [];
const keys = (big: boolean, full: boolean) => ({
	big, full,
	run: (name: string) => { done.push(name); }, move: (by: number) => { done.push(`단계 ${by}`); }, slide: (by: number) => { done.push(`슬라이드 ${by}`); },
	flip: (by: number) => { done.push(`버전 ${by}`); }, use: () => { done.push('쓰기'); }, open: () => { done.push('화면 가득'); }, close: () => { done.push('끝내기'); }
});
const side = keys(false, false);
const big = keys(true, false);
const full = keys(true, true);

/** 그 자리에서 키를 눌렀을 때 한 일. 한 일이 있을 때만 브라우저의 기본 동작을 막아야 한다 */
function press(on: typeof side, key: string, over: KeyboardEventInit & { at?: string } = {}): string | null {
	const { at = '.stage', ...init } = over;
	const code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key;
	const event = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init });
	const listen = (heard: KeyboardEvent) => { chooserKey(heard, on); };
	window.addEventListener('keydown', listen);
	done = [];
	document.querySelector(at)?.dispatchEvent(event);
	window.removeEventListener('keydown', listen);
	expect(event.defaultPrevented).toBe(done.length > 0);
	return done.length ? done.join() : null;
}

beforeEach(() => {
	document.body.innerHTML = '<div class="stage" tabindex="-1"></div><button></button><input><select><option>1</option></select>';
});
afterEach(() => { vi.restoreAllMocks(); });

describe('고르기 화면의 키', () => {
	it('좌우는 단계, 위아래는 슬라이드다', () => {
		expect(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].map((key) => press(side, key))).toEqual(['단계 1', '단계 -1', '슬라이드 1', '슬라이드 -1']);
	});

	it('하나만 크게 볼 때 V로 넘겨 보고 엔터로 쓴다. 나란히 볼 때는 보고 있는 하나가 없어 듣지 않는다', () => {
		expect([press(big, 'v'), press(big, 'V', { shiftKey: true }), press(big, 'Enter')]).toEqual(['버전 1', '버전 -1', '쓰기']);
		expect([press(side, 'v'), press(side, 'Enter')]).toEqual([null, null]);
		// 한글 자판에서도 자리로 듣는다.
		expect(press(big, 'ㅍ', { code: 'KeyV' })).toBe('버전 1');
	});

	it('누르고 있어도 단계만 이어서 넘긴다', () => {
		expect([press(big, 'ArrowRight', { repeat: true }), press(big, 'v', { repeat: true }), press(big, 'Enter', { repeat: true })]).toEqual(['단계 1', null, null]);
	});

	it('화면 가득 볼 때는 발표 화면의 키로 넘기고 Esc로 끝낸다', () => {
		expect([' ', 'PageDown', 'ArrowDown', 'ArrowRight'].map((key) => press(full, key))).toEqual(['단계 1', '단계 1', '단계 1', '단계 1']);
		expect(['PageUp', 'ArrowUp', 'ArrowLeft'].map((key) => press(full, key))).toEqual(['단계 -1', '단계 -1', '단계 -1']);
		expect([press(full, 'f'), press(full, 'Escape'), press(side, 'f'), press(side, 'Escape')]).toEqual(['끝내기', '끝내기', '화면 가득', null]);
	});

	it('초점을 받은 단추의 스페이스와 엔터는 그 단추의 것이다. 다른 키는 듣는다', () => {
		for (const on of [big, full]) expect([press(on, ' ', { at: 'button' }), press(on, 'Enter', { at: 'button' })]).toEqual([null, null]);
		expect(press(full, 'v', { at: 'button' })).toBe('버전 1');
	});

	it('저장과 되돌리기는 편집 화면과 같은 키다. 브라우저의 다른 단축키는 막지 않는다', () => {
		const meta = { metaKey: true };
		expect([press(side, 's', meta), press(side, 'z', meta), press(side, 'z', { ...meta, shiftKey: true })]).toEqual(['save', 'undo', 'redo']);
		expect([press(big, 'v', meta), press(full, 'f', { ctrlKey: true }), press(side, 'ArrowLeft', { altKey: true }), press(side, 'ArrowLeft', meta)]).toEqual([null, null, null, null]);
	});

	it('글을 쓰거나 고르는 칸에서는 저장만 듣고, 메뉴가 열려 있으면 아무 키도 듣지 않는다', () => {
		const every = (at: string) => [press(full, 'ArrowRight', { at }), press(full, 'v', { at }), press(full, 'z', { at, metaKey: true }), press(full, 's', { at, metaKey: true })];
		expect(['input', 'select'].map(every)).toEqual(Array(2).fill([null, null, null, 'save']));
		document.body.insertAdjacentHTML('beforeend', '<div role="menu"><i></i></div>');
		expect([every('.stage'), every('i')]).toEqual([[null, null, null, 'save'], [null, null, null, null]]);
	});
});
