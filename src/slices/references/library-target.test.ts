/** 참조를 복사하고 요청을 남길 대상은 한 자리에서 고른다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, settle, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const read = <T>(value: T) => ({ value, spread: 0, source: 'pdf' as const });
const deck = (id: string, measurements?: object): LibraryItemJson => ({
	...fields, id, kind: 'deck', title: id, media: [media(1), media(2)],
	detail: { pages: [{ image: media(1) }, { image: media(2) }], ...measurements && { measurements } }
});
const measured = deck('deck-day', { palette: [{ role: 'text', color: read('#111111'), share: read(0.1) }] });
const site: LibraryItemJson = { ...fields, id: 'site-day', kind: 'site', title: '첫 화면', media: [media(3)], detail: { captures: [media(3)] } };

it.each([false, true])('PDF의 편집 권한과 잠금(held=%s)을 요청 칸에 구분해서 보낸다', async (held) => {
	const { target } = await showLibrary([measured], 'item=deck-day&piece=page-2', (url) => url === '/api/library' ? Response.json({
		items: [measured], sets: [], statements: [], statementTags: [], writable: false, held,
		reasons: { v: 1, like: ['여백'], dislike: ['가독성'] }
	}) : undefined);
	const request = part(target, '[data-requested]');
	expect(request.textContent).toBe('item:deck-day/page-2');
	expect(request.getAttribute('data-writable')).toBe(held ? 'null' : 'false');
});

async function show(items: LibraryItemJson[], query: string) {
	const copies: string[] = [];
	vi.stubGlobal('navigator', { clipboard: { writeText: async (text: string) => { copies.push(text); } } });
	const screen = await showLibrary(items, query);
	const content = part(screen.target, '.library-detail-content');
	// 묶음을 고르는 칸은 대상과 다른 일이다.
	const selects = () => [...content.querySelectorAll('select')].filter((one) => !one.closest('[data-grouping]'));
	return {
		...screen, copies, content, selects, requested: () => content.querySelector('[data-requested]')?.textContent,
		async pick(value: string) {
			selects()[0].value = value;
			selects()[0].dispatchEvent(new Event('change', { bubbles: true }));
			await settle();
		}
	};
}

it('고르개 하나로 고른 대상을 참조 복사와 요청이 함께 쓰고, 재지 않은 값은 내놓지 않는다', async () => {
	const { selects, click, content, copies, requested, pick, query } = await show([measured], 'item=deck-day');
	expect(selects().map((one) => one.getAttribute('aria-label'))).toEqual(['대상']);
	expect([...selects()[0].options].map((one) => one.textContent.trim())).toEqual(['항목 전체', '1쪽', '2쪽', '팔레트']);
	await click('에이전트용 주소 복사', content);
	// 쪽을 넘기면 대상도 그 쪽이 된다.
	await click('다음 쪽', content);
	expect(selects()[0].value).toBe('page-2');
	expect(requested()).toBe('item:deck-day/page-2');
	await click('에이전트용 주소 복사', content);
	await pick('palette');
	expect(query()).toMatchObject({ piece: 'palette', sheet: '2' });
	expect(requested()).toBe('item:deck-day/palette');
	await click('에이전트용 주소 복사', content);
	await pick('');
	expect(requested()).toBe('item:deck-day');
	expect(copies).toEqual(['item:deck-day', 'item:deck-day/page-2', 'item:deck-day/palette']);
});

it('주소가 가리킨 값은 재지 않은 덱에서도 고른 채 남고, 나눌 것이 없는 항목에는 고르개가 없다', async () => {
	const { selects, click, content, copies } = await show([deck('deck-day'), site], 'item=deck-day&piece=chart');
	expect(selects()[0].value).toBe('chart');
	expect([...selects()[0].options].map((one) => one.textContent.trim())).toEqual(['항목 전체', '1쪽', '2쪽', '차트']);
	await click('다음 항목');
	expect(selects()).toEqual([]);
	await click('에이전트용 주소 복사', content);
	expect(copies).toEqual(['item:site-day']);
});
