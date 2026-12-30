import { afterEach, describe, expect, it, vi } from 'vitest';
import { deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';

// 발표 화면을 손가락으로 누른다. 오른쪽 3분의 1 은 다음, 왼쪽 3분의 1 은 이전이고, 가운데는 화면의 단추만 보인다. 폭은 600px 이다.

async function present(o: Parameters<typeof start>[0] = {}): Promise<Harness> {
	Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 600 });
	const h = start({ boot: deckBoot('present'), ...o });
	h.begin(0);
	await flush();
	return h;
}
/** 손가락으로 x 를 누르고 to 에서 뗀다. 브라우저처럼 포인터 사건이 먼저 온다 */
async function tap(x: number, to = x, on: Element = document.body): Promise<void> {
	on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
	if (to !== x) on.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch' }));
	for (const [type, at] of [['touchstart', x], ['touchend', to]] as const) {
		const point = { identifier: 1, clientX: at, clientY: 300 };
		const event = new Event(type, { bubbles: true, cancelable: true });
		Object.assign(event, { touches: type === 'touchend' ? [] : [point], changedTouches: [point] });
		on.dispatchEvent(event);
	}
	await flush();
}
const shown = (h: Harness): number => h.root.querySelectorAll('[data-shown]').length;
const turns = (h: Harness): string[] => h.playback.events.flatMap((e) => ('next' in e ? ['next'] : 'prev' in e ? ['prev'] : []));

afterEach(() => { vi.unstubAllGlobals(); });

describe('손가락으로 누르기', () => {
	it('좌우 가장자리는 넘기기만 하고 단추를 보이지 않는다', async () => {
		const h = await present();
		await tap(410);
		await tap(190);
		expect(turns(h)).toEqual(['next', 'prev']);
		expect(shown(h)).toBe(0);
	});

	it('가운데는 단추만 보이고 넘기지 않는다. 한 번 더 누르면 단추를 숨긴다', async () => {
		const h = await present();
		await tap(300);
		expect(shown(h)).toBe(2);
		await tap(210);
		expect(shown(h)).toBe(0);
		expect(turns(h)).toEqual([]);
	});

	it('주소를 복사한 답이 오기 전에 가운데를 눌러 숨기면 늦은 답이 단추를 다시 띄우지 않는다', async () => {
		let done = (): void => {};
		const boot = deckBoot('present', { references: {
			deck: '덱 「시험」 (decks/demo/deck.json)',
			slides: ['a', 'b'].map((id) => ({ line: `- 「${id}」`, edit: `/decks/demo/edit?segment=${id}` }))
		} });
		const h = await present({ boot, copyText: () => new Promise((resolve) => { done = resolve; }) });
		await tap(300);
		h.root.querySelector<HTMLButtonElement>('button.ph-slide-reference')?.click();
		await tap(300);
		expect(shown(h)).toBe(0);
		done();
		await flush();
		expect(shown(h)).toBe(0);
	});

	it('요청 목록이 옆에 열려 있으면 남은 무대의 폭을 셋으로 나눈다', async () => {
		vi.stubGlobal('innerWidth', 600);
		vi.stubGlobal('innerHeight', 300);
		const boot = deckBoot('present', { requests: { url: '/api/requests', deck: 'demo', events: '/api/events', ask: '기다려 줘' } });
		const h = await present({ boot, hub: {} });
		h.root.querySelector<HTMLButtonElement>('button.ph-slide-request')?.click();
		h.root.querySelector<HTMLButtonElement>('[data-request-act="list"]')?.click();
		await flush();
		expect(h.root.style.getPropertyValue('--ph-side')).toBe('300px');
		await tap(250);
		await tap(50);
		expect(turns(h)).toEqual(['next', 'prev']);
	});

	it('요청을 적는 칸을 누르거나 쓸면 글 칸 밖이라도 넘기지 않는다', async () => {
		const boot = deckBoot('present', { requests: { url: '/api/requests', deck: 'demo', events: '/api/events', ask: '기다려 줘' } });
		const h = await present({ boot, hub: {} });
		h.root.querySelector<HTMLButtonElement>('button.ph-slide-request')?.click();
		const name = h.root.querySelector('.ph-request-name');
		if (name === null) throw new Error('칸이 없다');
		await tap(500, 500, name);
		await tap(500, 300, name);
		expect(turns(h)).toEqual([]);
	});

	it('가운데에서 시작해도 가로로 쓸면 넘기고 단추는 보이지 않는다', async () => {
		const h = await present();
		await tap(300, 200);
		expect(turns(h)).toEqual(['next']);
		expect(shown(h)).toBe(0);
	});
});
