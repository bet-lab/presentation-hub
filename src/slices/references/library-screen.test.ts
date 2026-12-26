/** 참고 화면을 띄워 타일에서 상세로 갔다가 돌아온다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const items: LibraryItemJson[] = ['첫 화면', '다음 화면', '끝 화면'].map((title, i) => ({ ...fields, id: 'site-' + i, kind: 'site', title }));

it('다음 항목으로 넘긴 뒤 닫아도 처음 연 타일로 돌아온다', async () => {
	const { button, click, press, query, tile } = await showLibrary(items);
	await click(tile('첫 화면'));
	await click('다음 항목');
	expect(query().item).toBe('site-1');
	button('다음 항목').focus();
	await press('Escape');
	expect(query().item).toBeUndefined();
	expect(document.activeElement).toBe(tile('첫 화면'));
});

it('파일로 올린 애셋의 원본은 목록에서 거르고, 주소로 열거나 묶음에 넣은 자리에서만 보인다', async () => {
	const uploaded = { ...fields, title: '강 지도', media: [media(1)], collected: { at: '2026-12-26T01:02:03.000Z', how: '파일 올리기' } };
	const shelf: LibraryItemJson[] = [
		...items, { ...uploaded, id: 'site-river', kind: 'site', detail: { captures: [media(1)] } },
		{ ...uploaded, id: 'asset-river', kind: 'asset', from: 'site-river', detail: { kind: 'image', value: media(1) } }
	];
	const sets = [{ id: 'map', name: '지도', about: [], members: [{ item: 'site-river' }] }];
	const reply = (url: string) => url === '/api/library' ? Response.json({
		items: shelf, reasons: { v: 1, like: ['여백'], dislike: ['가독성'] }, sets, statements: [], statementTags: [], writable: true
	}) : undefined;
	const entries = (target: HTMLElement) => [...target.querySelectorAll('button[data-entry]')].map((tile) => tile.getAttribute('data-entry')).toSorted();
	const listed = await showLibrary(shelf, 'q=강', reply);
	expect(entries(listed.target)).toEqual(['asset-river']);
	const linked = await showLibrary(shelf, 'item=site-river', reply);
	expect(linked.target.querySelector('#library-detail-title')?.textContent).toBe('강 지도');
	expect(entries(linked.target)).toContain('site-river');
	const grouped = await showLibrary(shelf, 'set=map', reply);
	expect(entries(grouped.target)).toEqual(['site-river']);
});
