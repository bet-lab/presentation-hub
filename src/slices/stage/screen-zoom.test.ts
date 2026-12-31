import { describe, expect, it } from 'vitest';
import { PLAN, WAITING, deckBoot, flush, passFrames, start, type Harness } from './deck-player-harness.client.ts';
import { ANNOTATING } from './mount.client.ts';
import { fakePlayback } from './playback-fake.client.ts';

// 발표 화면의 확대. 시험의 창과 덱 캔버스가 모두 1280×800 이라 원래 크기의 배율은 1 이고 화면의 점이 곧 캔버스의 점이다.

const press = (code: string): void => {
	for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: code }));
};
const pointer = (on: Element, type: string, x: number, y: number, more: PointerEventInit = {}): boolean =>
	on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, ...more }));
const drag = (on: Element, from: readonly [number, number], to: readonly [number, number], more: PointerEventInit = {}): void => {
	pointer(on, 'pointerdown', ...from, more);
	pointer(on, 'pointermove', ...to, more);
	pointer(on, 'pointerup', ...to, more);
};
const present = async (at: number | null = 1, o: Parameters<typeof start>[0] = {}): Promise<Harness> => {
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(at);
	await flush();
	return h;
};
/** 다음 키로 자동 진행이 있는 자리 1 에 닿아 1.1초를 보냈다. 장면 시각이 흐르고 있어, 탭이 다시 보이면 같은 자리를 다시 그린다 */
const forward = async (): Promise<Harness> => {
	const h = await present(0, {
		heldFrames: true, playback: fakePlayback({ flowing: true }),
		expandDeck: () => ({ ...WAITING, stops: WAITING.stops.map((stop, i) => (i === 1 ? { ...stop, dur: 0 } : stop)) })
	});
	await passFrames(h);
	press('ArrowRight');
	await passFrames(h);
	h.advance(1100);
	return h;
};
const layer = (h: Harness): HTMLElement => {
	const found = h.root.querySelector<HTMLElement>('.ph-zoom-pick');
	if (found === null) throw new Error('고르는 층이 없다');
	return found;
};
const picking = (h: Harness): boolean => h.root.querySelector('.ph-zoom-pick') !== null;
const zoom = (h: Harness): unknown => h.linkSource.state().zoom;
const stage = (h: Harness): HTMLElement => {
	const found = h.root.querySelector<HTMLElement>('.ph-stage:not([inert])');
	if (found === null) throw new Error('무대가 없다');
	return found;
};
/** 가운데를 눌러 두 배로 확대한다 */
const enlarge = (h: Harness, x = 640, y = 400): void => {
	press('KeyZ');
	drag(layer(h), [x, y], [x, y]);
};
const moves = (h: Harness): unknown[] => h.playback.events.filter((e) => !('settled' in e) && !('tick' in e)).slice(1);
const dues = (h: Harness): unknown[] => h.playback.events.filter((e) => 'autoDue' in e);
/** 원래 크기의 무대. jsdom 은 0 인 자리를 줄여 적는다 */
const ORIGINAL = 'translate(0px) scale(1)';
const MIDDLE = { x: 320, y: 200, w: 640, h: 400 };

describe('발표 화면의 확대', () => {
	it('Z 를 누르고 그림을 누르면 그 자리를 두 배로 확대하고, 다시 누르면 원래 크기로 돌아온다. 덱은 움직이지 않는다', async () => {
		const h = await present();
		press('KeyZ');
		expect(picking(h)).toBe(true);
		expect(zoom(h)).toBeUndefined();
		drag(layer(h), [640, 400], [640, 400]);
		expect(picking(h)).toBe(false);
		expect(zoom(h)).toEqual(MIDDLE);
		expect(stage(h).style.transform).toBe('translate(-640px, -400px) scale(2)');
		press('KeyZ');
		expect(zoom(h)).toBeUndefined();
		expect(stage(h).style.transform).toBe(ORIGINAL);
		expect(moves(h)).toEqual([]);
		expect(h.linkSource.state().at).toBe(1);
	});

	it('끌어 두른 네모를 확대하고, 거의 전체를 두르면 다시 고르게 둔다', async () => {
		const h = await present();
		press('KeyZ');
		drag(layer(h), [5, 5], [1270, 790]);
		expect([picking(h), zoom(h)]).toEqual([true, undefined]);
		drag(layer(h), [900, 200], [580, 400]);
		expect(zoom(h)).toEqual({ x: 580, y: 200, w: 320, h: 200 });
	});

	it('Esc 는 고르기를 그만두고 원래 크기로 되돌린다. 확대하지 않았으면 받지 않는다', async () => {
		const h = await present();
		press('KeyZ');
		press('Escape');
		expect(picking(h)).toBe(false);
		enlarge(h);
		press('Escape');
		expect(zoom(h)).toBeUndefined();
		const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'Escape' });
		document.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('확대한 동안 끌면 보이는 자리만 옮긴다. 장면은 끌기를 받지 않고, 끌고 난 누름도 받지 않는다', async () => {
		const h = await present();
		enlarge(h);
		const got: string[] = [];
		const inside = stage(h).appendChild(document.createElement('button'));
		for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click']) inside.addEventListener(type, () => got.push(type));
		drag(inside, [600, 400], [500, 440]);
		inside.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
		expect(zoom(h)).toEqual({ x: 370, y: 180, w: 640, h: 400 });
		// 끌기 시작한 것을 알 때까지의 누름과, 그것을 거둔다는 알림만 받는다
		expect(got).toEqual(['pointerdown', 'pointercancel']);
		expect(moves(h)).toEqual([]);
	});

	it('확대한 동안에도 끌지 않고 누른 장면의 단추는 그대로 받고, 값을 끌어 정하는 칸도 제 끌기를 갖는다', async () => {
		const h = await present();
		enlarge(h);
		const got: string[] = [];
		const inside = stage(h).appendChild(document.createElement('button'));
		const slider = stage(h).appendChild(document.createElement('input'));
		inside.addEventListener('click', () => got.push('click'));
		slider.addEventListener('pointermove', () => got.push('slide'));
		drag(inside, [600, 400], [602, 401]);
		inside.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
		drag(slider, [600, 400], [700, 400]);
		expect(got).toEqual(['click', 'slide']);
		expect(zoom(h)).toEqual(MIDDLE);
		expect(moves(h)).toEqual([]);
	});

	it('단추 위에서 끌면 그 누름으로 생긴 초점을 거두고, 누르기만 했거나 전부터 있던 초점은 둔다', async () => {
		const h = await present();
		enlarge(h);
		const inside = stage(h).appendChild(document.createElement('button'));
		/** 브라우저는 누른 단추에 초점을 준 뒤 움직임을 알린다 */
		const pull = (to: readonly [number, number]): void => {
			pointer(inside, 'pointerdown', 600, 400);
			inside.focus();
			pointer(inside, 'pointermove', ...to);
			pointer(inside, 'pointerup', ...to);
		};
		pull([500, 440]);
		expect(document.activeElement).toBe(document.body);
		press('KeyZ');
		expect(zoom(h)).toBeUndefined();
		enlarge(h);
		pull([602, 401]);
		expect(document.activeElement).toBe(inside);
		pull([500, 440]);
		expect(document.activeElement).toBe(inside);
	});

	it('다음·이전·번호·발표자 보기의 이동과 저절로 넘어간 자리는 모두 원래 크기로 연다', async () => {
		const h = await present(0, { expandDeck: () => PLAN });
		const go: Record<string, () => void> = {
			'같은 슬라이드의 다음 멈춤점': () => press('ArrowRight'),
			'다음 슬라이드': () => press('ArrowRight'),
			이전: () => press('ArrowLeft'),
			'발표자 보기': () => h.linkSource.onCommand({ action: 'goto', at: 2 }),
			번호: () => { press('Digit1'); press('Enter'); }
		};
		for (const [name, step] of Object.entries(go)) {
			enlarge(h);
			expect([name, zoom(h)]).toEqual([name, MIDDLE]);
			step();
			expect([name, zoom(h)]).toEqual([name, undefined]);
			await flush();
			expect([name, stage(h).style.transform]).toEqual([name, ORIGINAL]);
		}
	});

	it('고르는 중에 넘겨도 고르기가 끝난다', async () => {
		const h = await present();
		press('KeyZ');
		press('ArrowRight');
		expect(picking(h)).toBe(false);
	});
});

describe('확대와 자동 진행', () => {
	it('확대한 동안 넘어가지 않고, 돌아오면 남은 시간만 기다렸다 넘어가며, 넘어간 자리는 원래 크기다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		press('KeyZ');
		expect(h.timers()).not.toContain(1500);
		drag(layer(h), [640, 400], [640, 400]);
		h.advance(60_000);
		h.elapse();
		await flush();
		expect(dues(h)).toEqual([]);
		press('KeyZ');
		expect(h.timers()).toContain(400);
		h.fire(400);
		await flush();
		expect(dues(h)).toHaveLength(1);
		expect(zoom(h)).toBeUndefined();
	});

	it('요청을 적느라 멈춰 있던 대기는 확대를 풀어도 이어지지 않는다', async () => {
		const h = await present(1, { expandDeck: () => WAITING, boot: REQUESTS, hub: {} });
		press('KeyR');
		h.fire(1500);
		await flush();
		enlarge(h);
		press('KeyR');
		h.elapse();
		await flush();
		expect(dues(h)).toEqual([]);
	});

	it('발표자 보기에서 고르는 동안에도 멈추고, 그만두면 남은 시간만 잇는다. 청중 화면에는 아무것도 띄우지 않는다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		expect(h.timers()).not.toContain(1500);
		h.advance(2000);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		expect([picking(h), zoom(h), document.documentElement.dataset.zoom]).toEqual([false, undefined, undefined]);
		h.linkSource.onCommand({ action: 'unzoom', win: 'w1' });
		expect(h.timers()).toContain(400);
		expect(h.timers()).not.toContain(3500);
		h.fire(400);
		await flush();
		expect(dues(h)).toHaveLength(1);
	});

	it('발표자 보기에서 고른 영역을 확대하면 멈춘 채로 이어지고, 되돌릴 때 남은 시간을 잇는다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: MIDDLE });
		expect(h.timers()).not.toContain(3500);
		expect(h.timers()).not.toContain(400);
		h.linkSource.onCommand({ action: 'unzoom', win: 'w1' });
		expect(h.timers()).toContain(400);
	});

	it('발표자 보기에서 거의 전체를 둘러 확대할 것이 없으면 바로 남은 시간을 잇는다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: { x: 0, y: 0, w: 1280, h: 800 }, win: 'w1' });
		expect([zoom(h), h.timers().includes(400)]).toEqual([undefined, true]);
	});

	it('고르던 발표자 보기가 소식 없이 사라지면 3.5초 뒤에 남은 시간을 잇는다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		expect(h.timers().filter((ms) => ms === 3500)).toHaveLength(1);
		h.fire(3500);
		expect(h.timers()).toContain(400);
	});

	it('한 창이 고르기를 그만두거나 소식이 끊겨도 다른 창이 고르는 동안은 멈춰 있고, 마지막 창이 놓을 때 잇는다', async () => {
		const aim = (h: Harness, win: string): void => h.linkSource.onCommand({ action: 'aim', at: 1, win });
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		aim(h, 'w1');
		aim(h, 'w2');
		h.linkSource.onCommand({ action: 'unzoom', win: 'w2' });
		expect(h.timers()).not.toContain(400);
		aim(h, 'w2');
		// w2 가 전체를 둘러 확대할 것이 없었다
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: { x: 0, y: 0, w: 1280, h: 800 }, win: 'w2' });
		expect([zoom(h), h.timers().includes(400)]).toEqual([undefined, false]);
		h.linkSource.onCommand({ action: 'unzoom', win: 'w1' });
		expect(h.timers()).toContain(400);
	});

	it('발표자 보기가 고르기를 그만둬도 이 화면에서 고르던 것은 그대로다', async () => {
		const h = await present();
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		press('KeyZ');
		h.linkSource.onCommand({ action: 'unzoom', win: 'w1' });
		expect(picking(h)).toBe(true);
	});

	it('탭이 가려졌다 같은 자리로 다시 보이면 확대한 영역과 남은 시간이 그대로다', async () => {
		for (const cover of [false, true]) {
			const h = await forward();
			enlarge(h);
			const shown = stage(h).style.transform;
			if (cover) press('KeyB');
			for (const hidden of [true, false, true, false]) h.setHidden(hidden);
			await passFrames(h);
			if (cover) press('KeyB');
			expect([cover, zoom(h), stage(h).style.transform, h.linkSource.state().at]).toEqual([cover, MIDDLE, shown, 1]);
			expect(h.timers().filter((ms) => ms === 400 || ms === 1500)).toEqual([]);
			press('KeyZ');
			expect(h.timers().filter((ms) => ms === 400 || ms === 1500)).toEqual([400]);
			h.close();
		}
	});

	it('발표자 보기에서 고르는 사이 탭이 가려졌다 보여도 남은 시간은 그대로다. 확대하지 않았으면 전처럼 처음부터 센다', async () => {
		for (const aimed of [true, false]) {
			const h = await forward();
			if (aimed) h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
			h.setHidden(true);
			h.setHidden(false);
			await passFrames(h);
			if (aimed) h.linkSource.onCommand({ action: 'unzoom', win: 'w1' });
			expect([aimed, h.timers().filter((ms) => ms === 400 || ms === 1500)]).toEqual([aimed, [aimed ? 400 : 1500]]);
			h.close();
		}
	});

	it('이 화면의 고르기를 그만둬도 발표자 보기에서 고르고 있으면 멈춰 있다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.advance(1100);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		press('KeyZ');
		press('KeyZ');
		expect(h.timers()).not.toContain(400);
		h.linkSource.onCommand({ action: 'unzoom', win: 'w1' });
		expect(h.timers()).toContain(400);
	});

	it('다른 자리의 고르기 알림은 버리고, 가린 동안에는 받지 않으며, 넘기거나 가리면 놓는다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		h.linkSource.onCommand({ action: 'aim', at: 0 });
		h.linkSource.onCommand({ action: 'aim' });
		expect(h.timers()).not.toContain(3500);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		press('KeyB');
		expect(h.timers()).not.toContain(3500);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		expect(h.timers()).not.toContain(3500);
		press('KeyB');
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1' });
		expect(h.timers()).toContain(3500);
		press('ArrowRight');
		await flush();
		expect(h.timers()).not.toContain(3500);
	});

	it('확대한 채 직접 넘기면 앞 자리의 대기는 사라진다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		enlarge(h);
		press('ArrowRight');
		await flush();
		h.elapse();
		await flush();
		expect(dues(h)).toEqual([]);
	});
});

describe('확대와 화면 가리기', () => {
	it('가린 동안에는 고르거나 되돌리지 않고, 걷으면 확대한 자리가 그대로 있다', async () => {
		const h = await present();
		enlarge(h);
		press('KeyB');
		expect(h.linkSource.state()).toMatchObject({ cover: 'black', zoom: MIDDLE });
		expect(h.root.querySelector<HTMLElement>('.ph-zoom-back')?.hidden).toBe(true);
		press('KeyZ');
		press('Escape');
		drag(document.body, [600, 400], [500, 400]);
		h.linkSource.onCommand({ action: 'unzoom' });
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: { x: 0, y: 0, w: 640, h: 400 } });
		expect(zoom(h)).toEqual(MIDDLE);
		press('ArrowRight');
		expect(h.linkSource.state().cover).toBeUndefined();
		expect(zoom(h)).toEqual(MIDDLE);
		expect(h.root.querySelector<HTMLElement>('.ph-zoom-back')?.hidden).toBe(false);
	});

	it('고르는 중에 가리면 고르기를 그만둔다', async () => {
		const h = await present();
		press('KeyZ');
		press('KeyW');
		expect(picking(h)).toBe(false);
		press('KeyZ');
		expect(picking(h)).toBe(false);
	});
});

const REQUESTS = deckBoot('present', { requests: {
	url: '/api/requests', deck: 'demo', events: '/api/events', ask: '요청을 봐 주세요'
} });

describe('그림 위의 끌기를 갖는 도구는 하나다', () => {
	it('확대한 채 R 로 요청을 적으면 원래 크기로 돌아오고, 적던 중에 확대하면 요청 칸을 닫는다', async () => {
		const h = await present(1, { boot: REQUESTS, hub: {} });
		enlarge(h);
		press('KeyR');
		expect(zoom(h)).toBeUndefined();
		const box = (): boolean => h.root.querySelector<HTMLElement>('.ph-request')?.hidden === false;
		expect(box()).toBe(true);
		h.root.querySelector<HTMLButtonElement>('.ph-zoom-open')?.click();
		expect([box(), picking(h)]).toEqual([false, true]);
		press('KeyR');
		expect([box(), picking(h)]).toEqual([true, false]);
	});

	it('앱의 주석 도구가 켜져 있으면 확대한 그림은 그대로 두고 끌기를 받지 않으며, 고르기도 시작하지 않는다', async () => {
		const h = await present();
		enlarge(h);
		document.documentElement.setAttribute(ANNOTATING, '');
		try {
			drag(stage(h), [600, 400], [500, 400]);
			expect(zoom(h)).toEqual(MIDDLE);
			press('KeyZ');
			press('KeyZ');
			expect([picking(h), zoom(h)]).toEqual([false, undefined]);
		} finally {
			document.documentElement.removeAttribute(ANNOTATING);
		}
	});
});

describe('끝난 확대에 딸린 늦은 명령', () => {
	const turn = (h: Harness): number | undefined => h.linkSource.state().zoomTurn;
	const other = { x: 0, y: 0, w: 640, h: 400 };

	it('요청 칸을 열면 발표자 보기에서 고르던 것이 끝났다고 바로 알리고, 그 고르기에서 온 명령은 받지 않는다', async () => {
		const h = await present(1, { boot: REQUESTS, hub: {} });
		const old = turn(h);
		h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1', turn: old });
		const told = h.remembered.length;
		press('KeyR');
		expect([turn(h) === old, h.remembered.length > told]).toEqual([false, true]);
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: MIDDLE, win: 'w1', turn: old });
		expect([zoom(h), h.root.querySelector<HTMLElement>('.ph-request')?.hidden]).toEqual([undefined, false]);
		// 그 뒤에 새로 고른 것은 받는다
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: MIDDLE, win: 'w1', turn: turn(h) });
		expect(zoom(h)).toEqual(MIDDLE);
	});

	it('다른 곳에서 확대하거나 되돌리거나 넘기거나 가린 뒤에는, 그 전에 시작한 고르기와 옮기기와 되돌리기를 받지 않는다', async () => {
		const ends: Record<string, (h: Harness) => Promise<void> | void> = {
			확대: (h) => enlarge(h),
			'확대했다가 복귀': (h) => { enlarge(h); press('KeyZ'); },
			'확대했다가 복귀하고 다시 확대': (h) => { enlarge(h); press('KeyZ'); enlarge(h); },
			'넘겼다가 돌아옴': async () => { press('ArrowRight'); await flush(); press('ArrowLeft'); await flush(); },
			'가렸다가 걷음': () => { press('KeyB'); press('KeyB'); }
		};
		for (const [name, end] of Object.entries(ends)) {
			const h = await present(1, { expandDeck: () => PLAN });
			const old = turn(h);
			h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1', turn: old });
			await end(h);
			const now = zoom(h);
			h.linkSource.onCommand({ action: 'aim', at: 1, win: 'w1', turn: old });
			expect([name, h.timers().includes(3500)]).toEqual([name, false]);
			h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: other, win: 'w1', turn: old });
			h.linkSource.onCommand({ action: 'unzoom', win: 'w1', turn: old });
			expect([name, zoom(h)]).toEqual([name, now]);
			h.close();
		}
	});

	it('확대한 그림을 옮기는 동안에는 차례가 그대로라, 두 창이 이어서 옮긴다', async () => {
		const h = await present();
		enlarge(h);
		const now = turn(h);
		drag(stage(h), [600, 400], [500, 400]);
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: other, win: 'w1', turn: now });
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: MIDDLE, win: 'w2', turn: now });
		expect([turn(h), zoom(h)]).toEqual([now, MIDDLE]);
	});

	it('발표자 보기에서 거의 전체를 둘러 확대할 것이 없으면, 이 화면에서 고르던 것과 요청 칸을 그대로 둔다', async () => {
		const whole = { action: 'zoom', at: 1, zoom: { x: 0, y: 0, w: 1280, h: 800 }, win: 'w1' } as const;
		const h = await present(1, { boot: REQUESTS, hub: {} });
		press('KeyZ');
		h.linkSource.onCommand(whole);
		expect(picking(h)).toBe(true);
		press('KeyR');
		h.linkSource.onCommand(whole);
		expect(h.root.querySelector<HTMLElement>('.ph-request')?.hidden).toBe(false);
	});
});

describe('발표자 보기의 확대 명령', () => {
	it('보고 있던 자리에서 고른 영역이면 확대하고, 늦게 온 앞 자리의 것은 버린다', async () => {
		const h = await present();
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: { x: 700, y: 300, w: 100, h: 200 } });
		expect(zoom(h)).toEqual({ x: 590, y: 300, w: 320, h: 200 });
		h.linkSource.onCommand({ action: 'unzoom' });
		expect(zoom(h)).toBeUndefined();
		h.linkSource.onCommand({ action: 'zoom', at: 0, zoom: MIDDLE });
		h.linkSource.onCommand({ action: 'zoom', at: 1 });
		expect(zoom(h)).toBeUndefined();
	});

	it('발표자 보기에서 한 확대는 청중 화면에 단추를 띄우지 않는다. 이 화면에서 하면 배율과 원래 크기가 보인다', async () => {
		const h = await present();
		const back = h.root.querySelector<HTMLElement>('.ph-zoom-back');
		h.linkSource.onCommand({ action: 'zoom', at: 1, zoom: MIDDLE });
		expect(back?.hasAttribute('data-shown')).toBe(false);
		h.linkSource.onCommand({ action: 'unzoom' });
		enlarge(h);
		expect(back?.hasAttribute('data-shown')).toBe(true);
		expect(back?.textContent).toBe('200%원래 크기');
		back?.click();
		expect(zoom(h)).toBeUndefined();
	});

	it('확대하고 옮기고 되돌릴 때마다 발표자 보기에 알린다', async () => {
		const h = await present();
		const count = (): number => h.remembered.length;
		let before = count();
		enlarge(h);
		expect(count()).toBe(before + 1);
		before = count();
		drag(stage(h), [600, 400], [500, 400]);
		expect(count()).toBe(before + 1);
		press('KeyZ');
		expect(count()).toBe(before + 2);
	});

	it('닫으면 원래 크기로 돌려 두고, 찍는 문서에서는 확대하지 않는다', async () => {
		const h = await present();
		press('KeyZ');
		h.close();
		expect(document.documentElement.dataset.zoom).toBeUndefined();
		const captured = start({ boot: deckBoot('capture') });
		captured.begin(null);
		await flush();
		press('KeyZ');
		expect(picking(captured)).toBe(false);
	});
});
