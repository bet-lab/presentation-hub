/** 판정으로 거르고 메모와 쪽 본문에서 찾는다. 판정을 저장해 필터에서 벗어난 항목도 넘길 때까지는 목록에 남는다. */
import { expect, it, vi } from 'vitest';
import { countOpinions, find, matches, readFilters } from './filters.client.ts';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const deck: LibraryItemJson = {
	...fields, id: 'deck-one', kind: 'deck', title: '가을 발표', tags: ['dark'], media: [1, 2, 3].map(media),
	marks: { like: true, reasons: ['여백'], note: '숫자가 크게 보인다' },
	detail: { pages: [{ image: media(1), text: '표지' }, { image: media(2), text: 'Total Visits\n12' }, { image: media(3), text: 'Visits by region', note: '지도' }] }
};
const marked = (id: string, like?: boolean): LibraryItemJson => ({ ...fields, id, kind: 'site', title: id, ...like === undefined ? {} : { marks: { like } } });
const page = (search: string) => find(deck, search);

it('낱말의 순서와 상관없이 제목·메모·이유·쪽 본문에서 찾고, 본문에서 찾으면 그 쪽을 준다', () => {
	expect(page('')).toEqual({});
	expect(page('발표 숫자')).toEqual({});
	expect(page('여백')).toEqual({});
	expect(page('visits TOTAL')).toEqual({ page: 2 });
	expect(page('가을 region')).toEqual({ page: 3 });
	expect(page('지도')).toEqual({ page: 3 });
	// 서로 다른 쪽에 흩어진 낱말은 한 쪽을 보여 줄 수 없으므로 찾은 것으로 치지 않는다.
	expect(page('total region')).toBeNull();
	// PDF에서 뽑은 한글이 자모로 나뉘어 있어도 찾는다.
	expect(find({ ...deck, title: '가을 발표'.normalize('NFD') }, '가을')).toEqual({});
});

it('저장된 판정으로 거르고, 판정마다의 수는 나머지 필터를 따른다', () => {
	const items = [deck, marked('site-a', false), marked('site-b', false), marked('site-c')];
	const shown = (query: string) => items.filter((item) => matches(item, readFilters(new URLSearchParams(query)))).map(({ id }) => id);
	expect(shown('mark=like')).toEqual(['deck-one']);
	expect(shown('mark=dislike')).toEqual(['site-a', 'site-b']);
	expect(shown('mark=none')).toEqual(['site-c']);
	expect(shown('mark=other')).toHaveLength(4);
	expect(countOpinions(items, readFilters(new URLSearchParams('mark=like')))).toEqual({ like: 1, dislike: 2, none: 1 });
	expect(countOpinions(items, readFilters(new URLSearchParams('tab=site')))).toEqual({ like: 0, dislike: 2, none: 1 });
});

it('본문에서 찾은 타일은 그 쪽을 보이고 그 쪽으로 연다', async () => {
	const { click, query, tile } = await showLibrary([deck], 'q=region');
	const found = tile('가을 발표');
	expect(found.textContent).toContain('3쪽 본문에서 찾음');
	expect(found.querySelector('img')?.getAttribute('src')).toBe('/media/' + '3'.repeat(64));
	await click(found);
	expect(query()).toEqual({ q: 'region', item: 'deck-one', piece: 'page-3' });
});

it('판정 전만 볼 때 판정을 저장해도 다음 항목으로 이어진다', async () => {
	const items = [marked('site-a'), marked('site-b'), marked('site-c')];
	const { button, click, query, target } = await showLibrary(items, 'mark=none', (url, init) => {
		if (init?.method !== 'PUT') return undefined;
		items[0] = marked('site-a', true);
		return new Response(null, { status: 204 });
	});
	const shown = () => [...target.querySelectorAll('[data-entry]')].map((one) => one.getAttribute('data-entry'));
	await click(part(target, '[data-entry="site-a"]'));
	await click('좋아요', part(target, '[aria-labelledby="library-mark-heading"]'));
	await click('평가 저장');
	await vi.waitFor(() => { expect(target.querySelector<HTMLSelectElement>('[aria-label="평가"]')?.textContent).toContain('평가 전 2'); });
	expect(shown()).toEqual(['site-a', 'site-b', 'site-c']);
	expect(target.textContent).toContain('항목 1 / 3');
	await click('다음 항목');
	expect(query().item).toBe('site-b');
	expect(shown()).toEqual(['site-b', 'site-c']);
	expect(target.textContent).toContain('항목 1 / 2');
	expect(button('이전 항목').disabled).toBe(true);
});
