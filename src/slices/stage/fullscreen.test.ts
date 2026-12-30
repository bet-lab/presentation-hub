import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAN, deckBoot, errorBoot, flush, start, type Harness } from './deck-player-harness.client.ts';
import { documentFullscreen } from './fullscreen.client.ts';

// 전체화면. 발표 문서에서 F 키와 화면의 단추가 문서를 전체화면에 넣고 뺀다. 표준 길(requestFullscreen)이 없는 브라우저에서는
// webkit 접두사가 붙은 길을 부른다. 단추는 발표 문서에만 있고, 포인터가 움직인 동안과 키보드 초점이 있을 때만 보인다.

const tap = (code: string, target: EventTarget = document): void => {
	target.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
	target.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true, cancelable: true }));
};
const button = (h: Harness): HTMLButtonElement | null => h.root.querySelector('button.ph-fullscreen');
const present = async (o: Parameters<typeof start>[0] = {}): Promise<Harness> => {
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(null);
	await flush();
	return h;
};

describe('발표 문서의 전체화면', () => {
	it('F5는 새로고침 없이 전체화면에만 들어간다. 다른 조합은 브라우저가 받는다', async () => {
		const h = await present();
		const down = (code: string, init: KeyboardEventInit = {}) =>
			document.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true, ...init }));
		const before = h.linkSource.state();
		expect(down('F5')).toBe(false);
		expect(down('F5', { repeat: true })).toBe(false);
		document.dispatchEvent(new KeyboardEvent('keyup', { code: 'F5' }));
		h.fullscreen.set(true);
		expect(down('F5')).toBe(false);
		expect(h.fullscreen.calls).toEqual(['enter']);
		expect(h.linkSource.state()).toEqual(before);
		for (const init of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }]) expect(down('F5', init)).toBe(true);
		for (const init of [{ metaKey: true }, { ctrlKey: true }]) expect(down('KeyR', init)).toBe(true);
		h.close();
	});

	it('F 키가 전체화면에 넣고, 전체화면에서는 뺀다', async () => {
		const h = await present();
		tap('KeyF');
		expect(h.fullscreen.calls).toEqual(['enter']);
		h.fullscreen.set(true);
		tap('KeyF');
		expect(h.fullscreen.calls).toEqual(['enter', 'leave']);
		// 재생에는 넣지 않는다
		expect(h.playback.events.filter((e) => !('settled' in e) && !('seek' in e))).toEqual([]);
	});

	it('무대 밖에 단추를 두고, 단추가 전체화면에 넣고 뺀 뒤 초점을 놓는다', async () => {
		const h = await present();
		const control = button(h);
		expect(control?.type).toBe('button');
		expect(control?.closest('.ph-stage')).toBeNull();
		expect(control?.getAttribute('aria-label')).toBe('전체화면');
		expect(control?.getAttribute('aria-keyshortcuts')).toBe('F');
		expect(control?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		expect(control?.textContent).toBe('');
		control?.focus();
		control?.click();
		expect(h.fullscreen.calls).toEqual(['enter']);
		// 초점이 단추에 남으면 다음 방향키가 단추의 것이 된다
		expect(document.activeElement).not.toBe(control);
		h.fullscreen.set(true);
		expect(control?.getAttribute('aria-label')).toBe('전체화면 끝내기');
		control?.click();
		expect(h.fullscreen.calls).toEqual(['enter', 'leave']);
		h.fullscreen.set(false);
		expect(control?.getAttribute('aria-label')).toBe('전체화면');
	});

	it('단추는 포인터가 움직인 뒤에만 보이고, 가만히 두면 다시 숨는다', async () => {
		const h = await present();
		const control = button(h);
		expect(control?.hasAttribute('data-shown')).toBe(false);
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		expect(control?.hasAttribute('data-shown')).toBe(true);
		// 움직일 때마다 숨는 때를 다시 잰다. 걸린 타이머는 하나다
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		expect(h.timers().filter((ms) => ms === 2500)).toHaveLength(1);
		h.fire(2500);
		expect(control?.hasAttribute('data-shown')).toBe(false);
		document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		expect(control?.hasAttribute('data-shown')).toBe(true);
	});

	it('닫으면 단추를 거두고 포인터와 전체화면의 변화를 듣지 않는다', async () => {
		const h = await present();
		h.close();
		expect(button(h)).toBeNull();
		expect(h.fullscreen.listeners()).toBe(0);
		expect(h.timers().filter((ms) => ms === 2500)).toEqual([]);
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		expect(h.timers().filter((ms) => ms === 2500)).toEqual([]);
		tap('KeyF');
		expect(h.fullscreen.calls).toEqual([]);
	});

	it('전체화면을 못 하는 브라우저에서는 단추를 두지 않고 F 키도 받지 않는다', async () => {
		const h = await present({ fullscreenSupported: false });
		expect(button(h)).toBeNull();
		tap('KeyF');
		expect(h.fullscreen.calls).toEqual([]);
	});

	it.each(['capture', 'embed'] as const)('%s 문서에는 단추가 없고 F 키도 받지 않는다', async (mode) => {
		const h = start(mode === 'embed' ? {} : { boot: deckBoot(mode) });
		h.begin(null);
		await flush();
		expect(button(h)).toBeNull();
		tap('KeyF');
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		expect(h.fullscreen.calls).toEqual([]);
		expect(h.fullscreen.listeners()).toBe(0);
	});

	it('오류 화면에는 단추가 없다', async () => {
		const h = start({ boot: errorBoot('present', [{ rule: 'deck-json', path: '', message: '덱 파일을 JSON 으로 읽지 못했다' }]) });
		h.begin(null);
		await flush();
		expect(button(h)).toBeNull();
		tap('KeyF');
		expect(h.fullscreen.calls).toEqual([]);
	});

	it('펴지 못한 덱의 오류 화면에도 단추가 없고 F 키를 받지 않는다', async () => {
		const h = await present({ expandDeck: () => ({ ...PLAN, segments: [], stops: [] }) });
		expect(h.root.querySelector('.ph-error')).not.toBeNull();
		expect(button(h)).toBeNull();
		expect(h.fullscreen.listeners()).toBe(0);
		tap('KeyF');
		document.dispatchEvent(new Event('pointermove', { bubbles: true }));
		expect(h.fullscreen.calls).toEqual([]);
		expect(h.timers().filter((ms) => ms === 2500)).toEqual([]);
	});
});

describe('문서의 전체화면', () => {
	/** 문서와 뿌리 요소에 전체화면 길을 단다. 시험이 끝나면 뗀다 */
	const cleanups: (() => void)[] = [];
	const give = (target: object, name: string, value: unknown): void => {
		Object.defineProperty(target, name, { value, configurable: true, writable: true });
		cleanups.push(() => Reflect.deleteProperty(target, name));
	};
	afterEach(() => {
		for (const undo of cleanups.splice(0)) undo();
	});

	it('표준 길이 있으면 뿌리 요소의 requestFullscreen 과 문서의 exitFullscreen 을 부른다', () => {
		const request = vi.fn(() => Promise.resolve());
		const exit = vi.fn(() => Promise.resolve());
		const prefixed = vi.fn();
		give(document.documentElement, 'requestFullscreen', request);
		give(document.documentElement, 'webkitRequestFullscreen', prefixed);
		give(document, 'exitFullscreen', exit);
		give(document, 'fullscreenElement', null);
		const screen = documentFullscreen(document);
		expect(screen.supported()).toBe(true);
		expect(screen.active()).toBe(false);
		screen.enter();
		expect(request).toHaveBeenCalledTimes(1);
		expect(prefixed).not.toHaveBeenCalled();
		give(document, 'fullscreenElement', document.documentElement);
		expect(screen.active()).toBe(true);
		screen.leave();
		expect(exit).toHaveBeenCalledTimes(1);
	});

	it('표준 길이 없으면 webkit 접두사가 붙은 길을 부르고, 전체화면인지도 그 길로 읽는다', () => {
		const request = vi.fn();
		const exit = vi.fn();
		give(document.documentElement, 'webkitRequestFullscreen', request);
		give(document, 'webkitExitFullscreen', exit);
		give(document, 'webkitFullscreenElement', null);
		const screen = documentFullscreen(document);
		expect(screen.supported()).toBe(true);
		expect(screen.active()).toBe(false);
		screen.enter();
		expect(request).toHaveBeenCalledTimes(1);
		give(document, 'webkitFullscreenElement', document.documentElement);
		expect(screen.active()).toBe(true);
		screen.leave();
		expect(exit).toHaveBeenCalledTimes(1);
	});

	it('어느 길도 없으면 못 하는 것으로 알리고, 넣고 빼기를 불러도 던지지 않는다', () => {
		const screen = documentFullscreen(document);
		expect(screen.supported()).toBe(false);
		expect(screen.active()).toBe(false);
		expect(() => {
			screen.enter();
			screen.leave();
		}).not.toThrow();
	});

	it('브라우저가 전체화면을 거절해도(사용자 동작 없이 불렀다) 잡히지 않은 거절을 남기지 않는다', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		give(document.documentElement, 'requestFullscreen', () => Promise.reject(new TypeError('Permissions check failed')));
		give(document, 'exitFullscreen', () => Promise.reject(new TypeError('Document not active')));
		const screen = documentFullscreen(document);
		screen.enter();
		screen.leave();
		await new Promise((resolve) => setTimeout(resolve, 0));
		process.off('unhandledRejection', onUnhandled);
		expect(unhandled).toEqual([]);
	});

	it('표준과 접두사가 붙은 전체화면 변화를 모두 알리고, 듣기를 그만두면 알리지 않는다', () => {
		const screen = documentFullscreen(document);
		let heard = 0;
		const stop = screen.onChange(() => {
			heard += 1;
		});
		document.dispatchEvent(new Event('fullscreenchange'));
		document.dispatchEvent(new Event('webkitfullscreenchange'));
		expect(heard).toBe(2);
		stop();
		document.dispatchEvent(new Event('fullscreenchange'));
		expect(heard).toBe(2);
	});
});
