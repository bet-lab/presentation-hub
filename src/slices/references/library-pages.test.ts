/** 덱의 쪽을 앞뒤 단추, 방향키, 작은 그림으로 고른다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const pages = [1, 2, 3, 4];
const deck: LibraryItemJson = {
	...fields, id: 'deck-one', kind: 'deck', title: '무늬', media: pages.map(media), detail: { pages: pages.map((page) => ({ image: media(page) })) }
};
const short: LibraryItemJson = {
	...fields, id: 'deck-two', kind: 'deck', title: '한 쪽', media: [media(5)], detail: { pages: [{ image: media(5) }] }
};

it('작은 그림은 Tab 자리 하나를 나눠 쓰고, 방향키는 초점과 고른 쪽을 함께 옮긴다', async () => {
	const { button, click, press, query, target } = await showLibrary([deck], 'item=deck-one&piece=page-2');
	const strip = part(target, '[aria-label="쪽 선택"]');
	const stops = () => [...strip.querySelectorAll('button')].flatMap((one, i) => one.tabIndex === 0 ? [i + 1] : []);
	expect(stops()).toEqual([2]);
	button('2쪽').focus();
	await press('ArrowRight');
	expect(query().piece).toBe('page-3');
	expect(document.activeElement).toBe(button('3쪽'));
	expect(stops()).toEqual([3]);
	await click('4쪽');
	expect(button('다음 쪽').disabled).toBe(true);
	// 끝에서는 그 쪽에 머물고, 상세가 옆으로 밀리지 않게 키는 받아 둔다.
	expect(await press('ArrowRight', button('4쪽'))).toBe(true);
	expect(query().piece).toBe('page-4');
	await click('이전 쪽');
	expect(query().piece).toBe('page-3');
});

it('상세의 다른 자리에서도 방향키로 넘기고, 격자와 메모의 방향키는 가로채지 않는다', async () => {
	const { press, query, target, tile } = await showLibrary([deck, short], 'item=deck-one');
	await press('ArrowRight', part(target, 'aside'));
	expect(query().piece).toBe('page-2');
	await press('ArrowRight', document.body);
	expect(query().piece).toBe('page-3');
	expect(await press('ArrowLeft', part(target, 'textarea'))).toBe(false);
	await press('ArrowLeft', tile('무늬'));
	expect(query().piece).toBe('page-3');
});

it('쪽이 하나면 넘길 것을 두지 않는다', async () => {
	const { target } = await showLibrary([short], 'item=deck-two');
	expect(target.querySelector('[aria-label="쪽 선택"], [aria-label="다음 쪽"]')).toBeNull();
});
