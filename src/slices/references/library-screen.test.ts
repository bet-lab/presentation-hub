/** 참고 화면을 띄워 타일에서 상세로 갔다가 돌아온다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, showLibrary } from './library-screen-harness.svelte.ts';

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

it('쓰인 곳은 테마와 덱의 수만 적은 한 줄로 접혀 있고, 펼치면 덱을 제목으로 적는다', async () => {
	const from = { item: 'site-0', decks: ['spring'], themes: [{ id: 'ink', direct: true, via: ['site-1'] }, { id: 'blue', direct: false, via: ['site-1'] }] };
	const { target } = await showLibrary(items, 'item=site-0', (url) => url === '/api/library' ? Response.json({
		items, reasons: { v: 1, like: [], dislike: [] }, sets: [], statements: [], statementTags: [], writable: true, usage: [from], themeIssues: [], origins: { themes: [], tokens: [] },
		themes: [{ id: 'ink', name: '먹', status: 'adopted' }, { id: 'blue', name: '파랑', status: 'candidate' }], decks: [{ id: 'spring', theme: 'ink', title: '봄 발표' }]
	}) : undefined);
	const used = part<HTMLDetailsElement>(target, '[data-usage] details');
	const text = (node: Element) => node.textContent?.trim().replace(/\s+/g, ' ');
	expect(used.open).toBe(false);
	expect(text(part(used, 'summary'))).toBe('이 항목이 쓰인 곳 테마 2개 · 덱 1개');
	expect([...used.querySelectorAll('li')].map(text)).toEqual(['먹 · 채택 덱 · 봄 발표', '파랑 · 후보 다음 화면 경유 사용 덱 없음']);
	expect(used.querySelector('button')).toBeNull();
});

it('파일로 올린 애셋의 원본은 목록에서 거르고, 주소로 열거나 묶음에 넣은 자리에서만 보인다', async () => {
	const uploaded = { ...fields, title: '강 지도', media: [media(1)], collected: { at: '2026-12-26T01:02:03.000Z', how: '파일 올리기' } };
	const shelf: LibraryItemJson[] = [
		...items, { ...uploaded, id: 'site-0123456789abcdef01234567', kind: 'site', detail: { captures: [media(1)] } },
		{ ...uploaded, id: 'asset-river', kind: 'asset', from: 'site-0123456789abcdef01234567', detail: { kind: 'image', value: media(1) } }
	];
	const sets = [{ id: 'map', name: '지도', about: [], members: [{ item: 'site-0123456789abcdef01234567' }] }];
	const reply = (url: string) => url === '/api/library' ? Response.json({
		items: shelf, reasons: { v: 1, like: ['여백'], dislike: ['가독성'] }, sets, statements: [], statementTags: [], writable: true
	}) : undefined;
	const entries = (target: HTMLElement) => [...target.querySelectorAll('button[data-entry]')].map((tile) => tile.getAttribute('data-entry')).toSorted();
	const listed = await showLibrary(shelf, 'q=강', reply);
	expect(entries(listed.target)).toEqual(['asset-river']);
	const linked = await showLibrary(shelf, 'item=site-0123456789abcdef01234567', reply);
	expect(linked.target.querySelector('#library-detail-title')?.textContent).toBe('강 지도');
	expect(entries(linked.target)).toContain('site-0123456789abcdef01234567');
	const grouped = await showLibrary(shelf, 'set=map', reply);
	expect(entries(grouped.target)).toEqual(['site-0123456789abcdef01234567']);
});
