/** 상세의 그림을 화면 가득 열어 넘기고 닫는다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const deck: LibraryItemJson = {
	...fields, id: 'deck-one', kind: 'deck', title: '무늬', media: [1, 2, 3].map(media), detail: { pages: [1, 2, 3].map((page) => ({ image: media(page) })) }
};
const site: LibraryItemJson = { ...fields, id: 'site-one', kind: 'site', title: '화면' };

it('방향키로 쪽을 넘기고, Esc 는 그 창만 닫아 누른 단추로 돌아온다', async () => {
	const { button, click, press, query, target } = await showLibrary([deck], 'item=deck-one&piece=page-2');
	await click('화면 가득 보기');
	const open = '[role="dialog"]:not([data-state="closed"])';
	const dialog = () => document.querySelector(open);
	const shown = () => dialog()?.querySelector('img')?.getAttribute('src');
	expect(shown()).toBe('/media/' + '2'.repeat(64));
	expect(button('이전 그림').disabled).toBe(false);
	await press('ArrowRight', part(document, open));
	expect(shown()).toBe('/media/' + '3'.repeat(64));
	expect(query().piece).toBe('page-3');
	// 마지막 쪽에서는 더 가지 않는다.
	expect(button('다음 그림').disabled).toBe(true);
	await press('ArrowRight', part(document, open));
	expect(query().piece).toBe('page-3');

	await press('Escape', part(document, open));
	expect(dialog()).toBeNull();
	expect(query().item).toBe('deck-one');
	expect(document.activeElement).toBe(button('화면 가득 보기', target));
});

it('그림이 없는 항목에는 화면 가득 보기를 두지 않는다', async () => {
	const { button } = await showLibrary([site], 'item=site-one');
	expect(() => button('화면 가득 보기')).toThrow('0개');
});
