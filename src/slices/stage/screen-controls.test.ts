import { describe, expect, it } from 'vitest';
import { deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';

// 발표 화면의 단추 묶음. 에이전트용 주소 복사, 발표자 보기, 전체화면이 있고, 포인터가 움직이면 함께 보였다가 함께 숨는다. 마우스를 단추
// 위에 둔 채로도 덱을 넘기거나 H 를 누르면 숨는다. 브라우저가 P 로 연 창을 막으면 같은 단추가 숨지 않고 초점을 받아, 누르는 동작으로
// 다시 연다.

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
const note = (h: Harness): string | null | undefined => h.root.querySelector('.ph-control-note')?.textContent;
/** jsdom 은 포인터의 자리를 모르므로 :hover 를 흉내 낸다 */
const hover = (button: HTMLButtonElement): void => {
	const real = button.matches.bind(button);
	Object.assign(button, { matches: (selector: string) => selector === ':hover' || real(selector) });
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
	it('발표자 보기 단추가 전체화면 단추와 함께 보이고 함께 숨는다. 이름과 단축키는 글 없이 알린다', async () => {
		const { h } = await present();
		const button = presenter(h);
		expect(button.textContent).toBe('');
		expect(button.getAttribute('aria-label')).toBe('발표자 보기');
		expect(button.dataset.tip).toBe('발표자 보기 (P)');
		// 브라우저의 툴팁과 겹쳐 뜨지 않는다
		expect(button.title).toBe('');
		expect(button.getAttribute('aria-keyshortcuts')).toBe('P');
		expect(button.closest('.ph-stage')).toBeNull();
		expect(shown(h)).toEqual([]);
		point();
		expect(shown(h)).toEqual(['ph-control ph-laser', 'ph-control ph-pen', 'ph-control ph-zoom-open', 'ph-control ph-presenter-open', 'ph-control ph-fullscreen']);
		h.fire(2500);
		expect(shown(h)).toEqual([]);
	});

	it('단추 위에 마우스를 둔 동안에는 숨기지 않지만, 누르고 그대로 두면 숨긴다', async () => {
		const { h } = await present();
		const button = presenter(h);
		hover(button);
		move(1);
		h.fire(2500);
		expect(shown(h)).toHaveLength(5);
		button.click();
		h.fire(2500);
		expect(shown(h)).toEqual([]);
		// 전체화면이 되며 브라우저가 낸 움직임은 마우스의 자리가 그대로다
		move(1);
		expect(shown(h)).toEqual([]);
		move(2);
		h.fire(2500);
		expect(shown(h)).toHaveLength(5);
	});

	it('마우스를 단추 위에 둔 채로 덱을 넘기면 단추가 숨는다', async () => {
		const { h } = await present();
		hover(presenter(h));
		move(1);
		press('ArrowRight');
		await flush();
		expect(nexts(h)).toBe(1);
		expect(shown(h)).toEqual([]);
		expect(h.timers().filter((ms) => ms === 2500)).toEqual([]);
	});

	it('H 를 누르면 마우스가 단추 위에 있어도 숨고, 움직여도 나오지 않다가 다시 누르면 보인다', async () => {
		const { h } = await present();
		hover(presenter(h));
		move(1);
		expect(shown(h)).toHaveLength(5);
		press('KeyH');
		expect(shown(h)).toEqual([]);
		move(2);
		document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		expect(shown(h)).toEqual([]);
		press('KeyH');
		expect(shown(h)).toHaveLength(5);
		expect(nexts(h)).toBe(0);
	});

	it('숨겨 둔 동안에도 막힌 발표자 보기의 단추는 나오고, H 를 다시 누르거나 넘기면 물러난다', async () => {
		const { h, answer } = await present();
		answer('blocked');
		press('KeyH');
		press('KeyP');
		expect(shown(h)).toContain('ph-control ph-presenter-open');
		press('PageDown', presenter(h));
		await flush();
		expect(shown(h)).toEqual([]);
		// 숨겨 둔 것은 그대로다
		move(3);
		expect(shown(h)).toEqual([]);
	});

	it('키보드 초점이 있는 단추도 H 로 숨긴다. 덱을 넘길 때는 초점을 빼앗지 않는다', async () => {
		const { h } = await present();
		const button = presenter(h);
		button.focus();
		press('ArrowRight', button);
		await flush();
		expect(document.activeElement).toBe(button);
		// 초점이 남으면 :focus-visible 이 단추를 계속 보인다
		press('KeyH', button);
		expect(document.activeElement).not.toBe(button);
		expect(shown(h)).toEqual([]);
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
		// 아이콘만으로는 왜 남아 있는지 알 수 없어 까닭을 적는다
		expect(note(h)).toBe('브라우저가 새 창을 막았습니다. 누르면 다시 엽니다');
		h.fire(2500);
		expect(shown(h)).toContain('ph-control ph-presenter-open');
		expect(note(h)).not.toBe('');
		answer('opened');
		button.click();
		expect(opens()).toBe(2);
		expect(note(h)).toBe('');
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
		expect(shown(h)).toEqual(['ph-control ph-laser', 'ph-control ph-pen', 'ph-control ph-zoom-open', 'ph-control ph-presenter-open']);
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

describe('에이전트용 주소 복사 단추', () => {
	const references = {
		deck: '덱 「시험」 (decks/demo/deck.json)',
		slides: [
			{ line: '- 1번 「하나」 · 컴포넌트 a · segments[0] · id s1', edit: '/decks/demo/edit?segment=s1' },
			{ line: '- 2번 「둘」 · 컴포넌트 b · segments[1] · id s2', edit: '/decks/demo/edit?segment=s2' }
		]
	};
	const boot = deckBoot('present', { references });
	const copyButton = (h: Harness): HTMLButtonElement | null => h.root.querySelector('button.ph-slide-reference');
	const referenceTo = (slide: number, beat: number): string =>
		`${references.deck}\n${references.slides[slide]?.line}\n  ${location.origin}${references.slides[slide]?.edit}&beat=${beat}\n`;

	it('청중이 보는 슬라이드와 멈춤점을 담고, 어느 슬라이드인지 적었다가 단추와 함께 거둔다', async () => {
		const copied: string[] = [];
		const { h } = await present({ boot, copyText: async (text) => void copied.push(text) });
		const button = copyButton(h);
		expect(button?.getAttribute('aria-label')).toBe('에이전트용 주소 복사');
		point();
		expect(shown(h)).toContain('ph-control ph-slide-reference');
		button?.click();
		await flush();
		press('ArrowRight');
		await flush();
		button?.click();
		await flush();
		expect(note(h)).toBe('1번 슬라이드의 주소를 복사했습니다');
		press('ArrowRight');
		await flush();
		expect(note(h)).toBe('');
		button?.click();
		await flush();
		expect(note(h)).toBe('2번 슬라이드의 주소를 복사했습니다');
		expect(copied).toEqual([referenceTo(0, 0), referenceTo(0, 1), referenceTo(1, 0)]);
		h.fire(2500);
		expect(note(h)).toBe('');
		expect(shown(h)).toEqual([]);
	});

	it('클립보드에 담지 못하면 알린다', async () => {
		const { h } = await present({ boot });
		copyButton(h)?.click();
		await flush();
		expect(note(h)).toBe('주소를 클립보드에 담지 못했습니다');
	});

	/** 클립보드의 답을 붙잡아 둔 발표 문서 */
	async function held(): Promise<{ h: Harness; answer(next: Answer): void; done(): Promise<void> }> {
		let resolve = (): void => {};
		const { h, answer } = await present({ boot, copyText: () => new Promise((settle) => { resolve = settle; }) });
		return { h, answer, done: async () => { resolve(); await flush(); } };
	}

	it('답이 오기 전에 문서를 닫으면 아무것도 다시 띄우지 않는다', async () => {
		const { h, done } = await held();
		copyButton(h)?.click();
		h.close();
		await done();
		expect(h.timers().filter((ms) => ms === 2500)).toEqual([]);
	});

	it.each([
		['H 로 숨기면', () => press('KeyH')],
		['덱을 넘기면', () => press('ArrowRight')]
	])('답이 오기 전에 %s 늦은 답이 단추를 다시 띄우지 않는다', async (_, away) => {
		const { h, done } = await held();
		point();
		copyButton(h)?.click();
		away();
		await flush();
		await done();
		expect(shown(h)).toEqual([]);
		expect(note(h)).toBe('');
	});

	it('이어서 두 번 복사하면 앞 복사의 늦은 결과가 뒤 결과를 덮지 않는다', async () => {
		const failures: (() => void)[] = [];
		let turn = 0;
		const { h } = await present({ boot, copyText: () => {
			turn += 1;
			return turn === 1 ? new Promise((_, reject) => { failures.push(() => reject(new Error('막힘'))); }) : Promise.resolve();
		} });
		copyButton(h)?.click();
		copyButton(h)?.click();
		await flush();
		for (const fail of failures) fail();
		await flush();
		expect(note(h)).toBe('1번 슬라이드의 주소를 복사했습니다');
	});

	it('답이 늦어 단추가 저절로 숨었으면 다시 보이며 결과를 알린다', async () => {
		const { h, done } = await held();
		point();
		copyButton(h)?.click();
		h.fire(2500);
		expect(shown(h)).toEqual([]);
		await done();
		expect(note(h)).toBe('1번 슬라이드의 주소를 복사했습니다');
	});

	it('막힌 창의 안내가 떠 있으면 복사한 결과를 잠깐 보인 뒤 안내로 돌아온다', async () => {
		const { h, answer, done } = await held();
		answer('blocked');
		press('KeyP');
		const blocked = note(h);
		copyButton(h)?.click();
		await done();
		expect(note(h)).toBe('1번 슬라이드의 주소를 복사했습니다');
		h.fire(2500);
		expect(note(h)).toBe(blocked);
		expect(shown(h)).toContain('ph-control ph-presenter-open');
	});

	it('주소를 싣지 않은 문서에는 단추가 없다', async () => {
		const { h } = await present();
		expect(copyButton(h)).toBeNull();
	});
});
