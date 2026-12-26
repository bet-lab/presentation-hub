/** 참고 화면을 띄워 타일에서 상세로 갔다가 돌아온다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, showLibrary } from './library-screen-harness.svelte.ts';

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
