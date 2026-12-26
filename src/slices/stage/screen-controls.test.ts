import { describe, expect, it } from 'vitest';
import { deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';

// 발표 화면의 단추 묶음. 전체화면 옆에 발표자 보기 단추가 있고, 포인터가 움직이면 함께 보였다가 함께 숨는다. 브라우저가 P 로 연 창을
// 막으면 같은 단추가 숨지 않고 초점을 받아, 누르는 동작으로 다시 연다.

type Answer = 'opened' | 'blocked';

/** 발표자 보기를 여는 함수의 답을 바꿀 수 있는 발표 문서 */
async function present(o: Parameters<typeof start>[0] = {}): Promise<{ h: Harness; answer(next: Answer): void; opens(): number }> {
	const h = start({ boot: deckBoot('present'), ...o });
	let answer: Answer = 'opened';
	let opens = 0;
	h.begin(0, () => {
		opens += 1;
		return answer;
	});
	await flush();
	return { h, answer: (next) => (answer = next), opens: () => opens };
}
const presenter = (h: Harness): HTMLButtonElement => {
	const found = h.root.querySelector<HTMLButtonElement>('button.ph-presenter-open');
	if (found === null) throw new Error('발표자 보기 단추가 없다');
	return found;
};
const shown = (h: Harness): string[] => [...h.root.querySelectorAll('[data-shown]')].map((b) => b.className);
const press = (code: string, target: EventTarget = document): boolean => {
	const event = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true });
	target.dispatchEvent(event);
	target.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true }));
	return event.defaultPrevented;
};
const point = (): void => void document.dispatchEvent(new Event('pointermove', { bubbles: true }));
const move = (x: number): void => void document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, screenX: x, screenY: 10 }));
const nexts = (h: Harness): number => h.playback.events.filter((e) => 'next' in e).length;

describe('발표 화면의 단추', () => {
	it('발표자 보기 단추가 전체화면 단추와 함께 보이고 함께 숨는다. 글과 단축키를 이름에 담는다', async () => {
		const { h } = await present();
		const button = presenter(h);
		expect(button.textContent).toBe('발표자 보기 P');
		expect(button.getAttribute('aria-keyshortcuts')).toBe('P');
		expect(button.closest('.ph-stage')).toBeNull();
		expect(shown(h)).toEqual([]);
		point();
		expect(shown(h)).toEqual(['ph-control ph-presenter-open', 'ph-control ph-fullscreen']);
		h.fire(2500);
		expect(shown(h)).toEqual([]);
	});

	it('단추 위에 마우스를 둔 동안에는 숨기지 않지만, 누르고 그대로 두면 숨긴다', async () => {
		const { h } = await present();
		const button = presenter(h);
		// jsdom 은 포인터의 자리를 모르므로 :hover 를 흉내 낸다
		const real = button.matches.bind(button);
		Object.assign(button, { matches: (selector: string) => selector === ':hover' || real(selector) });
		move(1);
		h.fire(2500);
		expect(shown(h)).toHaveLength(2);
		button.click();
		h.fire(2500);
		expect(shown(h)).toEqual([]);
		// 전체화면이 되며 브라우저가 낸 움직임은 마우스의 자리가 그대로다
		move(1);
		expect(shown(h)).toEqual([]);
		move(2);
		h.fire(2500);
		expect(shown(h)).toHaveLength(2);
	});

	it('누르면 발표자 보기를 열고 초점을 놓는다', async () => {
		const { h, opens } = await present();
		const button = presenter(h);
		button.focus();
		button.click();
		expect(opens()).toBe(1);
		expect(document.activeElement).not.toBe(button);
	});

	it('P 로 연 창을 브라우저가 막으면 단추가 숨지 않고 초점을 받으며, 눌러 열리면 다시 숨는다', async () => {
		const { h, answer, opens } = await present();
		answer('blocked');
		press('KeyP');
		const button = presenter(h);
		expect(shown(h)).toContain('ph-control ph-presenter-open');
		expect(document.activeElement).toBe(button);
		h.fire(2500);
		expect(shown(h)).toContain('ph-control ph-presenter-open');
		answer('opened');
		button.click();
		expect(opens()).toBe(2);
		expect(document.activeElement).not.toBe(button);
		h.fire(2500);
		expect(shown(h)).toEqual([]);
	});

	it('막힌 뒤에도 방향키는 덱을 넘기고, 넘기면 단추가 물러난다. 스페이스와 엔터는 단추의 것이다', async () => {
		const { h, answer } = await present();
		answer('blocked');
		press('KeyP');
		const button = presenter(h);
		expect(press('Space', button)).toBe(false);
		expect(nexts(h)).toBe(0);
		expect(press('PageDown', button)).toBe(true);
		await flush();
		expect(nexts(h)).toBe(1);
		expect(document.activeElement).not.toBe(button);
		expect(shown(h)).toEqual([]);
	});

	it('전체화면을 못 하는 브라우저에서도 발표자 보기 단추는 있다', async () => {
		const { h } = await present({ fullscreenSupported: false });
		point();
		expect(shown(h)).toEqual(['ph-control ph-presenter-open']);
	});

	it('닫으면 묶음을 거두고, 찍는 문서와 embed 문서에는 두지 않는다', async () => {
		const { h } = await present();
		h.close();
		expect(h.root.querySelector('.ph-controls')).toBeNull();
		for (const o of [{ boot: deckBoot('capture') }, {}]) {
			const other = start(o);
			other.begin(null);
			await flush();
			expect(other.root.querySelector('.ph-controls')).toBeNull();
		}
	});
});
