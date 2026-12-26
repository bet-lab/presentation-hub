import { describe, expect, it } from 'vitest';
import {
	PLAN, WAITING, deckBoot, fakePlayback, flush, passFrames, start, FLOW, type Harness
} from './deck-player-harness.client.ts';

// 발표 화면 가리기. B 와 . 은 검은 화면, W 는 흰 화면이다. 같은 키나 넘기는 키를 누르면 풀리고, 풀 때 자리는 그대로다.

const press = (code: string, key = code): void => {
	for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key }));
};
const present = async (at: number | null = 0, o: Parameters<typeof start>[0] = {}): Promise<Harness> => {
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(at);
	await flush();
	return h;
};
const color = (h: Harness): string | null => h.root.querySelector<HTMLElement>('.ph-cover')?.dataset.color ?? null;
/** 덱을 옮긴 사건. 연 때의 건너뛰기는 뺀다 */
const moves = (h: Harness): unknown[] => h.playback.events.filter((e) => !('settled' in e) && !('tick' in e)).slice(1);

describe('발표 화면 가리기', () => {
	it.each([['KeyB', 'black'], ['Period', 'black'], ['KeyW', 'white']])('%s 가 화면을 가리고, 한 번 더 누르면 푼다', async (code, shown) => {
		const h = await present();
		press(code);
		expect(color(h)).toBe(shown);
		expect(h.linkSource.state().cover).toBe(shown);
		press(code);
		expect(color(h)).toBeNull();
		expect(h.linkSource.state().cover).toBeUndefined();
		expect(moves(h)).toEqual([]);
	});

	it('한글 입력 상태의 B 와 W 도 같은 키다', async () => {
		const h = await present();
		press('KeyB', 'ㅠ');
		expect(color(h)).toBe('black');
		press('KeyW', 'ㅈ');
		expect(color(h)).toBe('white');
	});

	it('다음·이전 키로 풀면 넘어가지 않고 풀리기만 하며, 그다음부터 넘어간다', async () => {
		const h = await present(1);
		for (const code of ['ArrowRight', 'Space', 'PageDown', 'ArrowLeft', 'PageUp']) {
			press('KeyB');
			press(code);
			expect([code, color(h)]).toEqual([code, null]);
		}
		expect(moves(h)).toEqual([]);
		expect(h.linkSource.state().at).toBe(1);
		press('ArrowRight');
		expect(moves(h)).toEqual([{ next: true }]);
	});

	it('Home·End 와 발표자 보기의 건너뛰기는 풀면서 그 자리로 간다', async () => {
		const h = await present(1);
		press('KeyB');
		press('End');
		expect(color(h)).toBeNull();
		press('KeyW');
		h.linkSource.onCommand({ action: 'goto', at: 0 });
		expect(color(h)).toBeNull();
		expect(moves(h)).toHaveLength(2);
	});

	it('발표자 보기의 명령으로도 가리고, 다음·이전 명령은 풀기만 한다', async () => {
		const h = await present(1);
		h.linkSource.onCommand({ action: 'coverBlack' });
		expect(color(h)).toBe('black');
		h.linkSource.onCommand({ action: 'next' });
		expect(color(h)).toBeNull();
		h.linkSource.onCommand({ action: 'coverWhite' });
		h.linkSource.onCommand({ action: 'prev' });
		expect(color(h)).toBeNull();
		h.linkSource.onCommand({ action: 'coverWhite' });
		h.linkSource.onCommand({ action: 'coverWhite' });
		expect(color(h)).toBeNull();
		expect(moves(h)).toEqual([]);
	});

	it('가리고 풀 때마다 발표자 보기에 알린다', async () => {
		const h = await present();
		const before = h.remembered.length;
		press('KeyB');
		expect(h.remembered).toHaveLength(before + 1);
		press('ArrowRight');
		expect(h.remembered).toHaveLength(before + 2);
	});

	it('가린 동안에는 저절로 넘어가지 않고, 풀면 대기를 처음부터 다시 센다', async () => {
		const h = await present(1, { expandDeck: () => WAITING });
		press('KeyB');
		h.fire(1500);
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
		press('KeyB');
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([]);
		expect(h.timers()).toContain(1500);
		h.fire(1500);
		await flush();
		expect(h.playback.events.filter((e) => 'autoDue' in e)).toEqual([{ autoDue: 1 }]);
	});

	it('가린 동안 닿은 자리의 그림은 멈춰 있고, 풀면 이어 흐른다', async () => {
		const h = await present(0, { heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW });
		await passFrames(h);
		press('ArrowRight');
		await flush();
		for (let i = 0; i < 8; i++) {
			h.advance(200);
			h.frame();
			await flush();
		}
		expect(h.frames()).toBe(1);
		press('KeyB');
		expect(h.frames()).toBe(0);
		press('KeyB');
		expect(h.frames()).toBe(1);
	});

	it('닫거나 덱을 그리지 못하면 걷는다. 찍는 문서에서는 받지 않는다', async () => {
		const h = await present();
		press('KeyB');
		h.close();
		expect(color(h)).toBeNull();
		const broken = await present(0, { expandDeck: () => ({ ...PLAN, segments: [], stops: [] }) });
		press('KeyB');
		expect(color(broken)).toBeNull();
		const captured = start({ boot: deckBoot('capture') });
		captured.begin(null);
		await flush();
		press('KeyB');
		expect(color(captured)).toBeNull();
	});
});
