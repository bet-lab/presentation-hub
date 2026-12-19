import { afterEach, describe, expect, it } from 'vitest';
import { listenViewKeys } from './keys.client.ts';

let stop: (() => void) | null = null;
afterEach(() => {
	stop?.();
	stop = null;
	document.body.replaceChildren();
});

/** 문서의 키를 듣고, 부른 동작의 이름을 차례로 모은다 */
function listen(): string[] {
	const calls: string[] = [];
	stop = listenViewKeys(document, {
		next: () => calls.push('next'),
		prev: () => calls.push('prev'),
		first: () => calls.push('first'),
		last: () => calls.push('last')
	});
	return calls;
}

const down = (code: string, init: KeyboardEventInit = {}, target: EventTarget = document.body): KeyboardEvent => {
	const event = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init });
	target.dispatchEvent(event);
	return event;
};
const up = (code: string, init: KeyboardEventInit = {}): void => {
	document.body.dispatchEvent(new KeyboardEvent('keyup', { code, key: init.key ?? code, bubbles: true }));
};

describe('발표자 보기의 키', () => {
	it('발표 화면과 같은 키로 넘기고, Home·End 는 처음과 마지막이다', () => {
		const calls = listen();
		for (const code of ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'End']) {
			down(code);
			up(code);
		}
		expect(calls).toEqual(['next', 'next', 'next', 'next', 'prev', 'prev', 'prev', 'first', 'last']);
	});

	it('받는 키의 기본 동작(쪽 굴리기)을 막고, 받지 않는 키는 두다', () => {
		listen();
		expect(down('ArrowRight').defaultPrevented).toBe(true);
		expect(down('KeyA').defaultPrevented).toBe(false);
	});

	it('눌러 둔 채 되풀이되는 누름과, 놓기 전에 다시 온 누름은 버린다', () => {
		const calls = listen();
		down('ArrowRight');
		down('ArrowRight', { repeat: true });
		down('ArrowRight');
		up('ArrowRight');
		down('ArrowRight');
		expect(calls).toEqual(['next', 'next']);
	});

	it('Cmd 를 놓거나 창이 초점을 잃으면 누른 키의 기록을 비운다', () => {
		const calls = listen();
		down('ArrowRight');
		up('MetaLeft', { key: 'Meta' });
		down('ArrowRight');
		window.dispatchEvent(new Event('blur'));
		down('ArrowRight');
		expect(calls).toEqual(['next', 'next', 'next']);
	});

	it('Ctrl·Meta·Alt 가 붙은 누름은 브라우저의 것이다', () => {
		const calls = listen();
		down('ArrowRight', { ctrlKey: true });
		down('ArrowLeft', { metaKey: true });
		down('Home', { altKey: true });
		expect(calls).toEqual([]);
	});

	it('단추에 초점이 있으면 스페이스와 엔터는 그 단추의 것이고, 방향키는 덱을 넘긴다', () => {
		const calls = listen();
		const go = document.createElement('button');
		document.body.append(go);
		expect(down('Space', {}, go).defaultPrevented).toBe(false);
		down('Enter', {}, go);
		down('ArrowRight', {}, go);
		expect(calls).toEqual(['next']);
	});

	it('돌려준 함수를 부르면 더 듣지 않는다', () => {
		const calls = listen();
		stop?.();
		stop = null;
		down('ArrowRight');
		expect(calls).toEqual([]);
	});
});
