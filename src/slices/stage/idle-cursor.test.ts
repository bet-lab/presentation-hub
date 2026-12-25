import { describe, expect, it } from 'vitest';
import { PLAN, deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';
import { CURSOR_IDLE_MS } from './idle-cursor.client.ts';

// 발표 화면의 커서. 마우스가 멈춰 있으면 감추고 움직이면 다시 보인다. 단추 위에 있거나 단추에 초점이 있으면 감추지 않는다.

const present = async (o: Parameters<typeof start>[0] = {}): Promise<Harness> => {
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(null);
	await flush();
	return h;
};
const hidden = (): boolean => document.documentElement.hasAttribute('data-cursor-hidden');
const move = (x: number): void => void document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, screenX: x, screenY: 10 }));
const waits = (h: Harness): number => h.timers().filter((ms) => ms === CURSOR_IDLE_MS).length;

describe('발표 화면의 커서', () => {
	it('연 뒤 마우스를 건드리지 않아도 감추고, 움직이면 다시 보였다가 멈추면 또 감춘다', async () => {
		const h = await present();
		expect(hidden()).toBe(false);
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(true);
		move(1);
		expect(hidden()).toBe(false);
		move(2);
		expect(waits(h)).toBe(1);
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(true);
	});

	it('마우스는 그대로인데 화면이 바뀌어 브라우저가 낸 움직임으로는 다시 보이지 않는다', async () => {
		const h = await present();
		move(5);
		h.fire(CURSOR_IDLE_MS);
		move(5);
		expect(hidden()).toBe(true);
		move(6);
		expect(hidden()).toBe(false);
	});

	it('마우스를 누르면 다시 보인다', async () => {
		const h = await present();
		h.fire(CURSOR_IDLE_MS);
		document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
		expect(hidden()).toBe(false);
		expect(waits(h)).toBe(1);
	});

	it('단추에 초점이 있으면 감추지 않고 다시 재며, 초점이 떠난 뒤에 감춘다', async () => {
		const h = await present();
		const button = document.createElement('button');
		h.root.append(button);
		button.focus();
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(false);
		expect(waits(h)).toBe(1);
		button.blur();
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(true);
	});

	it('마우스가 단추 위에 멈춰 있으면 감추지 않는다', async () => {
		const h = await present();
		const button = document.createElement('button');
		h.root.append(button);
		// jsdom 은 포인터의 자리를 모르므로 :hover 를 흉내 낸다
		const real = document.querySelector.bind(document);
		document.querySelector = (selector: string) => (selector.includes(':hover') ? button : real(selector));
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(false);
		// 누르고 그대로 두면 감춘다. 다시 움직이면 누르려는 때다
		button.click();
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(true);
		move(3);
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(false);
		document.querySelector = real;
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(true);
	});

	it('전체화면을 못 하는 브라우저에서도 감춘다', async () => {
		const h = await present({ fullscreenSupported: false });
		h.fire(CURSOR_IDLE_MS);
		expect(hidden()).toBe(true);
	});

	it('닫거나 오류 화면을 그리면 커서를 돌려주고 더 재지 않는다', async () => {
		const h = await present();
		h.fire(CURSOR_IDLE_MS);
		h.close();
		expect(hidden()).toBe(false);
		move(9);
		expect(waits(h)).toBe(0);
		const broken = await present({ expandDeck: () => ({ ...PLAN, segments: [], stops: [] }) });
		expect(broken.root.querySelector('.ph-error')).not.toBeNull();
		expect(waits(broken)).toBe(0);
	});

	it.each(['capture', 'embed'] as const)('%s 문서에서는 커서를 건드리지 않는다', async (mode) => {
		const h = start(mode === 'embed' ? {} : { boot: deckBoot(mode) });
		h.begin(null);
		await flush();
		move(1);
		expect(waits(h)).toBe(0);
		expect(hidden()).toBe(false);
	});
});
