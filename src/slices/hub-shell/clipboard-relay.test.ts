import { afterEach, expect, it, vi } from 'vitest';
import { relayClipboard } from './clipboard-relay.client.ts';

const stops: (() => void)[] = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
});

/** 이 창의 이벤트와 다른 탭이 받은 알림을 센다 */
function relayed() {
	const here = vi.fn();
	const there = vi.fn();
	const other = new BroadcastChannel('hub-clipboard');
	other.onmessage = ({ data }) => there(data);
	window.addEventListener('hub-clipboard', here);
	stops.push(relayClipboard(), () => other.close(), () => window.removeEventListener('hub-clipboard', here));
	return { here, there, other };
}
const settle = () => new Promise((done) => setTimeout(done, 20));

it('이 창이 담은 것은 다른 탭에, 다른 탭이 담은 것은 이 창에 담은 시각과 함께 한 번씩만 알린다', async () => {
	const { here, there, other } = relayed();
	window.dispatchEvent(new CustomEvent('hub-clipboard', { detail: 7 }));
	await vi.waitFor(() => expect(there).toHaveBeenCalledExactlyOnceWith(7));
	other.postMessage(9);
	await vi.waitFor(() => expect(here).toHaveBeenCalledTimes(2));
	expect(here).toHaveBeenLastCalledWith(expect.objectContaining({ detail: 9 }));
	await settle();
	expect(there).toHaveBeenCalledOnce();
	expect(here).toHaveBeenCalledTimes(2);
});

it('글을 골라 복사하거나 잘라낸 것만 알리고, 고른 글이 없거나 직접 담는 처리기가 받은 것은 두고 본다', () => {
	const { here } = relayed();
	const field = document.body.appendChild(document.createElement('input'));
	field.value = '고른 글';
	const fire = (type: string, handled = false) => {
		const event = new Event(type, { bubbles: true, cancelable: true });
		if (handled) event.preventDefault();
		field.dispatchEvent(event);
	};
	field.setSelectionRange(0, 0);
	fire('copy');
	expect(here).not.toHaveBeenCalled();
	field.select();
	fire('copy', true);
	expect(here).not.toHaveBeenCalled();
	fire('copy');
	fire('cut');
	expect(here).toHaveBeenCalledTimes(2);
});
