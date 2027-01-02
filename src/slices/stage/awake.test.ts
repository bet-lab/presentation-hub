import { describe, expect, it, vi } from 'vitest';
import { navigatorWake, SCREEN_AWAKE_MS, type ScreenWake, type WakeHold } from './awake.client.ts';
import { PLAN, deckBoot, errorBoot, fakePlayback, flush, start, type Harness } from './deck-player-harness.client.ts';
import { FULLSCREEN_CONTROL_IDLE_MS } from './fullscreen.client.ts';

// 발표하는 동안 기기의 화면을 켜 두는 일. 발표 문서만 청하고, 덱을 넘기거나 문서에서 무엇을 누르거나 발표자 보기가 명령을 보내거나 이 창으로
// 돌아오면 놓친 것을 다시 청한다. 마지막으로 쓴 지 한 시간이 지나면 놓는다.

const tap = (code: string): void => {
	document.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
	document.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true, cancelable: true }));
};

/** 브라우저의 켜 두기를 흉내 낸다. 받아 준 것을 차례로 적고, refuse 를 켜면 거절한다 */
function fakeWake() {
	const holds: (WakeHold & { released: boolean })[] = [];
	const state = { refuse: false, asked: 0 };
	const wake: ScreenWake = {
		supported: () => true,
		request: async () => {
			state.asked += 1;
			if (state.refuse) throw new DOMException('배터리가 아주 적다', 'NotAllowedError');
			const hold = {
				released: false,
				release: async () => {
					hold.released = true;
				}
			};
			holds.push(hold);
			return hold;
		}
	};
	return { wake, holds, state, live: () => holds.filter((hold) => !hold.released).length };
}

const present = async (o: Parameters<typeof start>[0] = {}): Promise<Harness> => {
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(null);
	await flush();
	return h;
};
const limits = (h: Harness): number => h.timers().filter((ms) => ms === SCREEN_AWAKE_MS).length;

describe('발표하는 동안 화면 켜 두기', () => {
	it('덱을 열면 켜 두고, 넘겨도 하나만 쥐며 시간을 처음부터 다시 잰다', async () => {
		const fake = fakeWake();
		const h = await present({ wake: fake.wake });
		expect(fake.live()).toBe(1);
		expect(limits(h)).toBe(1);
		tap('ArrowRight');
		await flush();
		tap('ArrowRight');
		await flush();
		expect(fake.state.asked).toBe(1);
		expect(limits(h)).toBe(1);
	});

	it('문서가 숨으면 브라우저가 거둔다. 숨은 동안에는 청하지 않고, 다시 보이면 또 청한다', async () => {
		const fake = fakeWake();
		const h = await present({ wake: fake.wake });
		const hide = (): void => {
			for (const hold of fake.holds) hold.released = true;
			h.setHidden(true);
		};
		hide();
		await flush();
		expect(fake.state.asked).toBe(1);
		h.setHidden(false);
		await flush();
		expect(fake.live()).toBe(1);
		// 쥐고 있으면 다시 보여도 더 청하지 않는다
		h.setHidden(false);
		await flush();
		expect(fake.state.asked).toBe(2);
		// 숨은 동안 넘긴 것도 보일 때까지 기다린다
		hide();
		tap('ArrowRight');
		await flush();
		expect(fake.state.asked).toBe(2);
		h.setHidden(false);
		await flush();
		expect(fake.live()).toBe(1);
	});

	it.each<[string, (h: Harness) => void]>([
		['덱을 넘기면', () => tap('ArrowRight')],
		['전체화면 단추를 누르면', (h) => h.root.querySelector<HTMLElement>('.ph-fullscreen')?.click()],
		['누른 것을 알리지 않는 장면의 단추를 눌러도', (h) => {
			const button = document.createElement('button');
			button.addEventListener('click', (event) => event.stopPropagation());
			h.root.append(button);
			button.click();
		}],
		['발표자 보기에서 시계만 다시 재도', (h) => h.linkSource.onCommand({ action: 'resetClock' })],
		['덱이 쓰지 않는 키를 눌러도', () => tap('ShiftLeft')],
		['장면의 입력 칸에 글을 써도', (h) => {
			const input = document.createElement('input');
			input.addEventListener('keydown', (event) => event.stopPropagation());
			h.root.append(input);
			input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true }));
		}],
		['마우스의 다른 단추를 눌러도', (h) => h.root.dispatchEvent(new MouseEvent('pointerdown', { button: 2, bubbles: true }))],
		['가렸던 문서로 돌아오면', (h) => {
			h.setHidden(true);
			h.setHidden(false);
		}],
		['가려지지 않은 채 다른 창을 쓰다 돌아와도', () => window.dispatchEvent(new FocusEvent('focus'))]
	])('마지막으로 쓴 지 한 시간이 지나면 놓고, %s 또 켜 둔다', async (_, use) => {
		const fake = fakeWake();
		const h = await present({ wake: fake.wake });
		h.fire(SCREEN_AWAKE_MS);
		expect(fake.live()).toBe(0);
		expect(limits(h)).toBe(0);
		use(h);
		await flush();
		expect(fake.live()).toBe(1);
		expect(limits(h)).toBe(1);
	});

	it('포인터를 움직이거나 키를 누른 채 두거나 장면이 초점을 옮긴 것은 쓴 것이 아니다', async () => {
		const fake = fakeWake();
		const h = await present({ wake: fake.wake });
		const button = document.createElement('button');
		h.root.append(button);
		h.fire(SCREEN_AWAKE_MS);
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', key: 'Shift', repeat: true, bubbles: true }));
		button.focus();
		expect(document.activeElement).toBe(button);
		await flush();
		expect(fake.state.asked).toBe(1);
		expect(limits(h)).toBe(0);
	});

	it('가렸던 문서로 돌아오면 남은 시간이 아니라 한 시간을 새로 잰다. 가린 것은 쓴 것이 아니다', async () => {
		const h = await present({ wake: fakeWake().wake });
		// 포인터를 움직이면 전체화면 단추를 숨길 시계가 뒤에 걸린다. 돌아오면 켜 두는 시계가 그보다 뒤로 간다
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		const watched = (): number[] => h.timers().filter((ms) => ms === SCREEN_AWAKE_MS || ms === FULLSCREEN_CONTROL_IDLE_MS);
		expect(watched()).toEqual([SCREEN_AWAKE_MS, FULLSCREEN_CONTROL_IDLE_MS]);
		h.setHidden(true);
		expect(watched()).toEqual([SCREEN_AWAKE_MS, FULLSCREEN_CONTROL_IDLE_MS]);
		h.setHidden(false);
		expect(watched()).toEqual([FULLSCREEN_CONTROL_IDLE_MS, SCREEN_AWAKE_MS]);
	});

	it('거절해도 발표는 그대로 넘어가고, 다음에 넘길 때 다시 청한다', async () => {
		const fake = fakeWake();
		fake.state.refuse = true;
		const h = await present({ wake: fake.wake });
		expect(fake.live()).toBe(0);
		fake.state.refuse = false;
		tap('ArrowRight');
		await flush();
		expect(h.linkSource.state().at).toBe(1);
		expect(fake.live()).toBe(1);
	});

	it('덱을 넘기지 않는 키(F, P)를 눌러도 다시 청하고 시간을 다시 잰다', async () => {
		for (const code of ['KeyF', 'KeyP']) {
			const fake = fakeWake();
			fake.state.refuse = true;
			const h = await present({ wake: fake.wake });
			expect(fake.live()).toBe(0);
			fake.state.refuse = false;
			tap(code);
			await flush();
			expect(h.linkSource.state().at, code).toBe(0);
			expect(fake.live(), code).toBe(1);
			expect(limits(h), code).toBe(1);
			h.close();
		}
	});

	it('답을 기다리는 동안에는 또 청하지 않고, 그 사이에 시간이 다 되거나 닫히면 늦게 받은 것을 바로 놓는다', async () => {
		const fake = fakeWake();
		const gates: (() => void)[] = [];
		const answer = async (): Promise<void> => {
			for (const open of gates.splice(0)) open();
			await flush();
		};
		const wake: ScreenWake = {
			supported: () => true,
			request: async () => {
				await new Promise<void>((resolve) => gates.push(resolve));
				return fake.wake.request();
			}
		};
		const h = await present({ wake });
		tap('ArrowRight');
		await flush();
		expect(gates).toHaveLength(1);
		h.fire(SCREEN_AWAKE_MS);
		await answer();
		expect(fake.holds.map((hold) => hold.released)).toEqual([true]);
		tap('ArrowRight');
		await flush();
		await answer();
		expect(fake.holds.map((hold) => hold.released)).toEqual([true, false]);
		h.fire(SCREEN_AWAKE_MS);
		tap('ArrowLeft');
		await flush();
		h.close();
		await answer();
		expect(fake.holds.map((hold) => hold.released)).toEqual([true, true, true]);
	});

	it('닫으면 놓고, 시간도 가시성도 누른 것도 초점도 더 보지 않는다', async () => {
		const fake = fakeWake();
		const h = await present({ wake: fake.wake });
		expect(h.visibilityListeners()).toBeGreaterThan(0);
		h.close();
		document.body.click();
		document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
		tap('ShiftLeft');
		window.dispatchEvent(new FocusEvent('focus'));
		await flush();
		expect(fake.state.asked).toBe(1);
		expect(fake.live()).toBe(0);
		expect(limits(h)).toBe(0);
		expect(h.visibilityListeners()).toBe(0);
	});

	it.each(['capture', 'embed'] as const)('%s 문서는 켜 두지 않는다', async (mode) => {
		const fake = fakeWake();
		const h = start({ ...(mode === 'embed' ? {} : { boot: deckBoot(mode) }), wake: fake.wake });
		h.begin(null);
		await flush();
		h.setHidden(true);
		h.setHidden(false);
		await flush();
		expect(fake.state.asked).toBe(0);
		expect(limits(h)).toBe(0);
	});

	it('발표하다 재생이 어긋나 오류 화면이 뜨면 놓는다', async () => {
		const fake = fakeWake();
		const inner = fakePlayback();
		let broken = false;
		const h = await present({
			wake: fake.wake,
			playback: {
				...inner,
				stepPlayback: (state, event) => {
					if (broken) throw new TypeError('재생의 상태가 맞지 않다');
					return inner.stepPlayback(state, event);
				}
			}
		});
		expect(fake.live()).toBe(1);
		broken = true;
		tap('ArrowRight');
		await flush();
		expect(h.root.querySelector('.ph-error')).not.toBeNull();
		expect(fake.live()).toBe(0);
		expect(limits(h)).toBe(0);
	});

	it('덱을 열지 못했거나 펴지 못한 오류 화면은 켜 두지 않는다', async () => {
		const unopened = fakeWake();
		const h = start({ boot: errorBoot('present', [{ rule: 'deck-json', path: '', message: '덱 파일을 JSON 으로 읽지 못했다' }]), wake: unopened.wake });
		h.begin(null);
		await flush();
		expect(unopened.live()).toBe(0);
		expect(limits(h)).toBe(0);
		const unexpanded = fakeWake();
		const empty = await present({ expandDeck: () => ({ ...PLAN, segments: [], stops: [] }), wake: unexpanded.wake });
		expect(empty.root.querySelector('.ph-error')).not.toBeNull();
		expect(unexpanded.live()).toBe(0);
		expect(limits(empty)).toBe(0);
	});

	it('켜 둘 수 없는 브라우저에서는 시간도 재지 않는다', async () => {
		const h = await present({ wake: { supported: () => false, request: () => Promise.reject(new Error('부르지 않는다')) } });
		tap('ArrowRight');
		await flush();
		expect(h.linkSource.state().at).toBe(1);
		expect(limits(h)).toBe(0);
	});
});

describe('브라우저의 켜 두기', () => {
	const navigatorWith = (wakeLock: unknown): Navigator => Object.create(navigator, { wakeLock: { value: wakeLock } });

	it('화면을 켜 두기를 청하고, 부르다 던진 것도 거절로 끝낸다', async () => {
		const hold = { released: false, release: async () => {} };
		const request = vi.fn(async () => hold);
		const wake = navigatorWake(navigatorWith({ request }));
		expect(wake.supported()).toBe(true);
		expect(await wake.request()).toBe(hold);
		expect(request).toHaveBeenCalledExactlyOnceWith('screen');
		const thrower = navigatorWake(navigatorWith({ request: () => { throw new TypeError('화면을 켜 둘 수 없다'); } }));
		await expect(thrower.request()).rejects.toThrow('화면을 켜 둘 수 없다');
	});

	it('이 길이 없는 브라우저는 켜 둘 수 없다고 알린다', () => {
		expect(navigatorWake(navigator).supported()).toBe(false);
	});
});

it('자동 반복은 오래 머물러도 화면을 켜 두고 일시정지나 종료 뒤에는 원래 한도를 쓴다', async () => {
	const prior = location.href;
	try {
		history.replaceState(null, '', '?loop=5');
		const fake = fakeWake();
		const h = await present({ wake: fake.wake });
		h.fire(SCREEN_AWAKE_MS);
		expect(fake.live()).toBe(1);
		tap('KeyK');
		h.fire(SCREEN_AWAKE_MS);
		expect(fake.live()).toBe(0);
		tap('KeyK');
		await flush();
		expect(fake.live()).toBe(1);
		tap('KeyX');
		expect(location.search).toBe('');
		h.fire(SCREEN_AWAKE_MS);
		expect(fake.live()).toBe(0);
	} finally {
		history.replaceState(null, '', prior);
	}
});
