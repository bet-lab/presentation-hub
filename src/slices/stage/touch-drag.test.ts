import { afterEach, describe, expect, it } from 'vitest';
import { ownTouchDrags } from './touch-drag.client.ts';

// 끌어 쓰는 자리에서 시작한 한 손가락의 끌기만 브라우저의 쓸기에서 뺀다. 누름을 되찾는지는 실제 브라우저 시험이 본다.

ownTouchDrags(document);

function touch(type: 'touchstart' | 'touchmove', on: Element, fingers = 1): Event {
	const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
	Object.assign(event, { touches: Array.from({ length: fingers }, (_, identifier) => ({ identifier })) });
	on.dispatchEvent(event);
	return event;
}
function place(action: string): Element {
	document.body.innerHTML = `<div style="touch-action: ${action}"><p>글</p></div>`;
	const inner = document.querySelector('p');
	if (!inner) throw new Error('시험할 자리가 없다');
	return inner;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('손가락 끌기의 주인', () => {
	it.each(['none', 'pinch-zoom'])('화면 밀기를 막은 자리(%s)의 안쪽에서 시작한 끌기는 쓸기가 아니다', (action) => {
		const inner = place(action);
		expect(touch('touchstart', inner).defaultPrevented).toBe(false);
		expect(touch('touchmove', inner).defaultPrevented).toBe(true);
	});

	it.each(['auto', 'manipulation', 'pan-y'])('밀 수 있는 자리(%s)의 끌기는 브라우저에 맡긴다', (action) => {
		const inner = place(action);
		touch('touchstart', inner);
		expect(touch('touchmove', inner).defaultPrevented).toBe(false);
	});

	it('두 손가락은 브라우저에 맡기고, 다음에 닿은 자리로 다시 정한다', () => {
		const inner = place('pinch-zoom');
		touch('touchstart', inner, 2);
		expect(touch('touchmove', inner, 2).defaultPrevented).toBe(false);
		touch('touchstart', document.body);
		expect(touch('touchmove', document.body).defaultPrevented).toBe(false);
	});
});
