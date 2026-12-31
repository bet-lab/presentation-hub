/** 받는 자리가 아닌 데 놓은 파일로 브라우저가 화면을 떠나지 않게 한다. */
import { afterEach, expect, it, vi } from 'vitest';
import { holdStrayFiles } from './stray-files.client.ts';

let stop = () => {};
afterEach(() => {
	stop();
	document.body.replaceChildren();
});

function drag(target: Element, type: string, { types = ['Files'], x = 50, y = 50 } = {}) {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
	const dataTransfer = { types, dropEffect: 'copy' };
	Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
	target.dispatchEvent(event);
	return { prevented: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

it('받는 자리가 아니면 받지 않는다고 답하고, 놓으면 알린다. 받는 자리와 글의 끌기, 화면을 지나간 것은 그대로 둔다', () => {
	const tell = vi.fn();
	stop = holdStrayFiles(tell);
	const margin = document.body.appendChild(document.createElement('div'));
	const zone = document.body.appendChild(document.createElement('div'));
	for (const type of ['dragover', 'drop']) zone.addEventListener(type, (event) => event.preventDefault());

	drag(margin, 'dragenter');
	expect(drag(margin, 'dragover')).toEqual({ prevented: true, effect: 'none' });
	drag(margin, 'dragleave', { x: 0, y: 0 });
	expect(tell).not.toHaveBeenCalled();
	drag(margin, 'dragenter');
	drag(margin, 'dragover');
	drag(margin, 'dragleave');
	expect(tell).toHaveBeenCalledOnce();
	expect(drag(margin, 'drop').prevented).toBe(true);
	expect(tell).toHaveBeenCalledTimes(2);

	drag(margin, 'dragenter');
	drag(margin, 'dragover');
	drag(zone, 'dragenter');
	drag(margin, 'dragleave');
	expect(drag(zone, 'dragover').effect).toBe('copy');
	drag(zone, 'drop');
	drag(zone, 'dragleave');
	expect(drag(margin, 'dragover', { types: ['text/plain'] }).prevented).toBe(false);
	expect(tell).toHaveBeenCalledTimes(2);
});

it('화면 안에서 시작한 끌기는 두고, 그 끌기가 취소되었거나 끝난 것을 놓쳤으면 다음 파일부터 다시 막는다', () => {
	stop = holdStrayFiles(vi.fn());
	const margin = document.body.appendChild(document.createElement('div'));
	const begin = () => margin.dispatchEvent(new MouseEvent('dragstart', { bubbles: true, cancelable: true }));
	const held = () => drag(margin, 'dragover').prevented;
	begin();
	expect(held()).toBe(false);
	margin.dispatchEvent(new MouseEvent('dragend', { bubbles: true }));
	expect(held()).toBe(true);
	// 끌던 요소가 사라지면 dragend가 오지 않는다. 끄는 동안에는 오지 않는 포인터 입력으로 끝난 것을 안다
	begin();
	margin.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
	expect(held()).toBe(true);
	margin.addEventListener('dragstart', (event) => event.preventDefault());
	begin();
	expect(held()).toBe(true);
});
