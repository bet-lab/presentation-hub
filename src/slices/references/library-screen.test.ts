/** 참고 화면을 띄워 타일에서 상세로 갔다가 돌아온다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const items: LibraryItemJson[] = ['첫 화면', '다음 화면', '끝 화면'].map((title, i) => ({ ...fields, id: 'site-' + i, kind: 'site', title }));

/** 도구 줄의 종류 단추를 차례대로 읽는다. */
const kinds = (target: HTMLElement) => [...target.querySelectorAll('[role="group"][aria-label="종류"] button')].map((button) => button.textContent.trim());

it('모은 것이 있는 종류의 단추만 보인다', async () => {
	const { target } = await showLibrary([...items, { ...fields, id: 'effect-sun', kind: 'effect', title: '해' }]);
	expect(kinds(target)).toEqual(['전체', '사이트', '효과']);
});

it('주소로 연 빈 종류는 그 단추를 누른 채 보이고 무엇이 없는지만 적는다', async () => {
	const { target, button, click } = await showLibrary(items, 'tab=taste');
	expect(kinds(target)).toEqual(['전체', '사이트', '취향']);
	expect(button('취향').getAttribute('aria-pressed')).toBe('true');
	expect(target.textContent).toContain('아직 모은 취향이 없습니다.');
	expect(target.textContent).not.toContain('pnpm');
	await click('전체');
	expect(kinds(target)).toEqual(['전체', '사이트']);
});

it('타일을 열거나 넘기면 고른 타일을 가려지지 않는 가까운 자리로 옮긴다', async () => {
	const { click, scrolls, tile } = await showLibrary(items);
	await click(tile('끝 화면'));
	expect(scrolls).toEqual([{ element: tile('끝 화면'), options: { block: 'nearest' } }]);
	await click('이전 항목');
	expect(scrolls.slice(1)).toEqual([{ element: tile('다음 화면'), options: { block: 'nearest' } }]);
});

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
