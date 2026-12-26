import { afterEach, describe, expect, it } from 'vitest';
import { deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';

// 발표 도중에 탭을 닫거나 다시 불러오려 할 때. 브라우저는 beforeunload 를 막은 문서에서만 묻는다.

/** 떠나려 할 때 브라우저가 묻는지 */
const asks = (): boolean => {
	const event = new Event('beforeunload', { cancelable: true });
	window.dispatchEvent(event);
	return event.defaultPrevented;
};

async function open(mode: 'present' | 'capture', at = 0): Promise<Harness> {
	const h = start({ boot: deckBoot(mode) });
	h.begin(at);
	await flush();
	return h;
}

afterEach(() => {
	document.body.replaceChildren();
});

describe('발표 화면을 떠나려 할 때', () => {
	it('한 번도 넘기지 않았으면 묻지 않고, 넘긴 뒤에는 묻는다', async () => {
		const h = await open('present', 1);
		expect(asks()).toBe(false);
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		expect(asks()).toBe(true);
		h.linkSource.onCommand({ action: 'prev' });
		await flush();
		expect(asks()).toBe(true);
	});

	it('같은 자리에 다시 서는 것은 넘긴 것이 아니다', async () => {
		const h = await open('present', 1);
		h.linkSource.onCommand({ action: 'goto', at: 1 });
		await flush();
		expect(asks()).toBe(false);
	});

	it('문서를 닫으면 그만 묻고, 화면을 찍는 문서는 묻지 않는다', async () => {
		const h = await open('present');
		h.linkSource.onCommand({ action: 'next' });
		await flush();
		h.close();
		expect(asks()).toBe(false);
		const captured = await open('capture');
		await captured.deck.seek(2);
		expect(asks()).toBe(false);
	});
});
