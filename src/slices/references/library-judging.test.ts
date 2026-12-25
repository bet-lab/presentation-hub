/** 상세를 읽는 동안에도 판정 칸이 보이고, 항목을 넘기며 판정을 이어서 한다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const items: LibraryItemJson[] = ['첫 화면', '다음 화면', '끝 화면'].map((title, i) => ({ ...fields, id: 'site-' + i, kind: 'site', title }));

it('다음 항목으로 가면 판정 칸은 같은 자리에서 그 항목의 판정을 받고, 앞 항목의 초안은 남는다', async () => {
	const { button, click, query, target } = await showLibrary(items, 'item=site-0');
	const mark = () => part(target, '[aria-labelledby="library-mark-heading"]');
	// 본문만 스크롤하는 칸 안에 판정이 있으면 긴 본문을 다 내려야 보인다.
	const content = part(target, '.library-detail-content');
	expect(content.contains(target.querySelector('[aria-label="크게 보기"]'))).toBe(true);
	expect(content.contains(mark())).toBe(false);

	await click('좋아요', mark());
	button('다음 항목').focus();
	await click('다음 항목');
	expect(query().item).toBe('site-1');
	expect(document.activeElement).toBe(button('다음 항목'));
	expect(button('좋아요', mark()).getAttribute('aria-pressed')).toBe('false');
	await click('싫어요', mark());
	await click('이전 항목');
	expect(button('좋아요', mark()).getAttribute('aria-pressed')).toBe('true');
});

it('새 항목은 본문의 처음부터 보인다', async () => {
	const { click, target } = await showLibrary(items, 'item=site-0');
	const content = part(target, '.library-detail-content');
	content.scrollTop = 300;
	await click('다음 항목');
	expect(content.scrollTop).toBe(0);
});
