import { afterEach, describe, expect, it } from 'vitest';
import { listenViewKeys } from './keys.client.ts';

let stop: (() => void) | null = null;
afterEach(() => {
	stop?.();
	stop = null;
	document.body.replaceChildren();
});

/** 문서의 키를 듣고, 부른 동작의 이름을 차례로 모은다. open 이면 전체 보기를 연 채로 시작한다 */
function listen(open = false, zoomed = false): string[] {
	const calls: string[] = [];
	const flip = (name: string) => (): void => {
		open = name === 'toggle' && !open;
		calls.push(name);
	};
	stop = listenViewKeys(document, {
		marks: { add: () => calls.push('표시'), write: () => calls.push('메모') },
		next: () => calls.push('next'),
		prev: () => calls.push('prev'),
		first: () => calls.push('first'),
		last: () => calls.push('last'),
		black: () => calls.push('black'),
		white: () => calls.push('white'),
		zoom: { toggle: () => calls.push('확대'), active: () => zoomed },
		notes: { scroll: (way) => calls.push(`노트 ${way}`), resize: (way) => calls.push(`글자 ${way}`) },
		number: { handles: () => false, press: (code) => calls.push(`번호 ${code}`), clear: () => undefined },
		overview: { isOpen: () => open, toggle: flip('toggle'), close: flip('close'), move: (step) => calls.push(`칸 ${step}`) }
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
	it('F5의 새로고침만 막고 다른 조합과 발표 상태를 그대로 둔다', () => {
		const calls = listen();
		expect(down('F5').defaultPrevented).toBe(true);
		expect(down('F5', { repeat: true }).defaultPrevented).toBe(true);
		for (const init of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }]) expect(down('F5', init).defaultPrevented).toBe(false);
		for (const init of [{ metaKey: true }, { ctrlKey: true }]) expect(down('KeyR', init).defaultPrevented).toBe(false);
		expect(calls).toEqual([]);
	});

	it('발표 화면과 같은 키로 넘기고, Home·End 는 처음과 마지막이다', () => {
		const calls = listen();
		for (const code of ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'End']) {
			down(code);
			up(code);
		}
		expect(calls).toEqual(['next', 'next', 'next', 'next', 'prev', 'prev', 'prev', 'first', 'last']);
	});

	it('단축키 표가 열려 있어도 클리커로 넘기고, Shift 를 누른 아래·위 방향키는 노트만 움직인다', () => {
		const calls = listen();
		const panel = document.createElement('dialog');
		panel.className = 'ph-key-panel';
		document.body.append(panel);
		for (const [code, shiftKey] of [['PageDown', false], ['ArrowDown', true], ['ArrowUp', true], ['ArrowUp', false]] as const) {
			expect(down(code, { shiftKey }, panel).defaultPrevented).toBe(true);
			up(code);
		}
		expect(calls).toEqual(['next', '노트 1', '노트 -1', 'prev']);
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

	it('O 는 전체 보기를 열고 닫고, 열려 있지 않을 때 Escape 는 건드리지 않는다', () => {
		const calls = listen();
		expect(down('Escape').defaultPrevented).toBe(false);
		down('KeyO');
		down('KeyO', { repeat: true });
		up('KeyO');
		down('KeyO');
		up('KeyO');
		expect(calls).toEqual(['toggle', 'toggle']);
	});

	it('Z 는 확대할 곳을 고르게 하고, Escape 는 확대한 동안에만 되돌린다. 전체 보기를 연 동안에는 받지 않는다', () => {
		const plain = listen();
		down('KeyZ');
		down('KeyZ', { repeat: true });
		up('KeyZ');
		expect(down('Escape').defaultPrevented).toBe(false);
		expect(plain).toEqual(['확대']);
		stop?.();
		const zoomed = listen(false, true);
		expect(down('Escape').defaultPrevented).toBe(true);
		expect(zoomed).toEqual(['확대']);
		stop?.();
		const browsing = listen(true, true);
		down('KeyZ');
		down('Escape');
		expect(browsing).toEqual(['close']);
	});

	it('전체 보기를 연 동안 방향키와 Home·End 는 칸을 옮기고, PageDown·PageUp 은 그대로 덱을 넘기며, Escape 는 닫는다', () => {
		const calls = listen(true);
		for (const code of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp', 'Escape', 'ArrowRight']) {
			expect(down(code).defaultPrevented, code).toBe(true);
			up(code);
		}
		expect(calls).toEqual(['칸 right', '칸 left', '칸 down', '칸 up', '칸 first', '칸 last', 'next', 'prev', 'close', 'next']);
	});

	it('전체 보기에서 방향키를 누르고 있으면 칸을 이어서 지나고, 넘기는 키는 그때도 한 번만 넘긴다', () => {
		const calls = listen(true);
		down('ArrowRight');
		down('ArrowRight', { repeat: true });
		down('PageDown');
		down('PageDown', { repeat: true });
		expect(calls).toEqual(['칸 right', '칸 right', 'next']);
	});

	it('전체 보기에서 스페이스와 엔터는 덱을 넘기지 않는다. 단추 밖이면 초점을 칸으로 되돌리고, 누르고 있는 엔터는 단추를 되풀이해 누르지 않는다', () => {
		const calls = listen(true);
		down('Space');
		down('Enter');
		expect(calls).toEqual(['칸 here', '칸 here']);
		const go = document.createElement('button');
		document.body.append(go);
		expect(down('Enter', {}, go).defaultPrevented).toBe(false);
		expect(down('Enter', { repeat: true }, go).defaultPrevented).toBe(true);
		expect(calls).toHaveLength(2);
	});

	it('돌려준 함수를 부르면 더 듣지 않는다', () => {
		const calls = listen();
		stop?.();
		stop = null;
		down('ArrowRight');
		expect(calls).toEqual([]);
	});
});

it('표시와 메모는 한 번씩만 받고 조합·수식키·입력 요소는 건드리지 않는다', () => {
	const calls = listen();
	const content = document.createElement('div');
	content.setAttribute('contenteditable', 'true');
	content.append(document.createElement('span'));
	const dialog = document.createElement('dialog');
	dialog.append(document.createElement('button'));
	const fields = [document.createElement('input'), document.createElement('textarea'), document.createElement('select')];
	document.body.append(content, dialog, ...fields);
	for (const code of ['KeyM', 'KeyR']) {
		for (const init of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
			expect(down(code, init).defaultPrevented).toBe(false);
		}
		for (const target of [...fields, content.firstChild ?? content, dialog.firstChild ?? dialog]) {
			expect(down(code, {}, target).defaultPrevented).toBe(false);
		}
		expect(down(code).defaultPrevented).toBe(true);
		down(code);
		down(code, { repeat: true });
		up(code);
	}
	down('Space');
	expect(calls).toEqual(['표시', '메모', 'next']);
});
