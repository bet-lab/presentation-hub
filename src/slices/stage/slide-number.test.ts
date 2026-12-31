import { afterEach, describe, expect, it } from 'vitest';
import { PLAN, deckBoot, flush, start, themeRoot, type Harness } from './deck-player-harness.client.ts';
import { TYPING_MS } from './slide-number.client.ts';

// 발표 화면에서 숫자를 누르고 Enter 를 누르면 그 번호의 슬라이드로 간다. 정지 자리 0·1 은 1번, 2 는 2번 슬라이드다.

afterEach(() => {
	document.body.replaceChildren();
});

async function presenting(at: number): Promise<Harness> {
	const h = start({ boot: deckBoot('present') });
	h.begin(at);
	await flush();
	return h;
}
const press = async (...codes: string[]): Promise<boolean> => {
	let taken = false;
	for (const code of codes) {
		const event = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });
		document.body.dispatchEvent(event);
		document.body.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
		taken = event.defaultPrevented;
	}
	await flush();
	return taken;
};
const at = (h: Harness): number => h.linkSource.state().at;

describe('발표 화면에서 번호로 가기', () => {
	it('숫자와 Enter 로 그 슬라이드의 도착 화면에 선다. 청중 화면에는 숫자를 보이지 않는다', async () => {
		const h = await presenting(1);
		const before = themeRoot(h.root).textContent;
		await press('Digit2');
		expect(at(h)).toBe(1);
		expect(themeRoot(h.root).textContent).toBe(before);
		await press('Enter');
		expect(at(h)).toBe(2);
		await press('Numpad0', 'Numpad1', 'NumpadEnter');
		expect(at(h)).toBe(0);
	});

	it('없는 번호와 쉰 뒤의 Enter 는 아무것도 하지 않는다. 숫자 없이 누른 Enter 는 받지 않는다', async () => {
		const h = await presenting(1);
		await press('Digit9', 'Enter');
		expect(at(h)).toBe(1);
		await press('Digit2');
		h.advance(TYPING_MS);
		expect(await press('Enter')).toBe(false);
		expect(at(h)).toBe(1);
	});

	it('넘기는 키를 누르면 앞에 누른 숫자를 지운다', async () => {
		const h = await presenting(0);
		await press('Digit2', 'ArrowRight', 'Enter');
		expect(at(h)).toBe(1);
	});
});

it('쪽 틀을 숨겨도 표시 번호로 첫 멈춤점을 찾는다', async () => {
	const h = start({ boot: deckBoot('present'), expandDeck: () => ({ ...PLAN, firstPage: 11 }) });
	h.begin(0);
	await flush();
	await press('Digit2', 'Enter');
	expect(at(h)).toBe(0);
	await press('Digit1', 'Digit2', 'Enter');
	expect(at(h)).toBe(2);
});
