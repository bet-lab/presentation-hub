/** 라이브와 작업 공간을 오갈 때 건너편에서 열 주소. 실제 이동과 없는 덱의 갈림은 tests/e2e/workspaces.spec.ts 가 본다 */
import { expect, it, vi } from 'vitest';
import { counterpart } from './counterpart.svelte.ts';

const page = vi.hoisted(() => ({}));
vi.mock('$app/state', () => ({ page }));

const at = (id: string | null, search = '', params: Record<string, string> = {}) =>
	Object.assign(page, { route: { id }, params, url: new URL('http://hub.test/' + search), shallow: null });

it('라이브와 실험에 다 있는 페이지는 건너편의 같은 페이지로 가고 보던 조건을 지킨다', () => {
	for (const [name, search] of [
		['decks', '?view=table&sort=title&q=pv'], ['slides', '?q=pv&from=book&sort=title'], ['library', '?tab=site&q=pv'], ['assets', '?item=asset-one'],
		['themes', '?theme=night&view=pair'], ['requests', '?q=pv&status=open']
	]) {
		const both = { live: `/(hub)/(live)/${name}${search}`, workspace: `/(hub)/w/[name]/${name}${search}` };
		at(`/(hub)/w/[name]/${name}`, search, { name: 'draft' });
		expect(counterpart()).toEqual(both);
		at(`/(hub)/(live)/${name}`, search);
		expect(counterpart()).toEqual(both);
	}
});

it('건너편에 없을 수 있는 요청 하나와 새 덱 표시는 들고 가지 않는다', () => {
	at('/(hub)/(live)/requests', '?q=pv&request=r1&deck=book');
	expect(counterpart().workspace).toBe('/(hub)/w/[name]/requests?q=pv');
	at('/(hub)/(live)/decks', '?new=1');
	expect(counterpart().workspace).toBe('/(hub)/w/[name]/decks');
	// 최종본은 라이브에만 있다. 그 검색어로 실험의 덱을 거르지 않는다
	at('/(hub)/(live)/decks/finals', '?q=pv');
	expect(counterpart().workspace).toBe('/(hub)/w/[name]/decks');
});

it('라이브에 없는 장면 화면에서는 고른 장면을 버리고 슬라이드 모음으로 간다', () => {
	at('/(hub)/w/[name]/scenes', '?scene=title&deck=book', { name: 'draft' });
	expect(counterpart()).toEqual({ live: '/(hub)/(live)/slides', workspace: '/(hub)/w/[name]/scenes?scene=title&deck=book' });
});

it('덱을 편집하고 있었으면 그 덱을 적어 첫 화면으로 보내고, 있는지는 서버가 가린다', () => {
	at('/(hub)/w/[name]/decks/[id]/edit', '?segment=a&beat=2&scene=title', { name: 'draft', id: 'book' });
	expect(counterpart()).toEqual({ live: '/?deck=book&segment=a&beat=2', workspace: '/w/[name]?deck=book&segment=a&beat=2' });
});

it('건너편에 짝이 없는 화면에서는 첫 화면으로 간다', () => {
	at('/(hub)/w/[name]/changes', '?deck=book&segment=a&beat=2', { name: 'draft' });
	expect(counterpart()).toEqual({ live: '/', workspace: '/w/[name]' });
});

it('다른 작업 공간에도 요청자와 덱 조건은 넘기되 개별 요청과 그 덱은 넘기지 않는다', () => {
	const scope = '?q=pv&status=done&requester=me&deckFilter=id%3Abook';
	at('/(hub)/(live)/requests', scope + '&request=r1&deck=other');
	expect(counterpart().workspace).toBe('/(hub)/w/[name]/requests' + scope);
});
