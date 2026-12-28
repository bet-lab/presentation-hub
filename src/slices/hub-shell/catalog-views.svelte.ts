import { resolve } from '$app/paths';
import { page } from '$app/state';
import { provideToolbarViews } from '$hub-ui/parts/toolbar-views.svelte.ts';
import { DECKS, FINALS, SLIDES } from './pages.values.ts';
import { ViewQuery } from './view-query.values.ts';
import { currentViewSearch } from './view-state.svelte.ts';

/** 목록을 떠나도 틀이 검색 조건을 기억한다. 새 덱 창처럼 동작을 일으키는 값은 다시 열지 않는다. */
export function shareCatalogViews(workspace: () => string | undefined) {
	let space = $state<string>();
	let decks = $state<ViewQuery['search']>('');
	let slides = $state<ViewQuery['search']>('');
	let finals = $state<ViewQuery['search']>('');
	$effect(() => {
		if (space !== workspace()) {
			space = workspace();
			decks = slides = finals = '';
		}
		const id = page.route.id;
		if (!DECKS.route.is(id) && !SLIDES.route.is(id) && id !== FINALS) return;
		const search = ViewQuery.of(currentViewSearch());
		const keep = (...keys: string[]) => keys.reduce((result, key) => result.with(key, search.get(key)), ViewQuery.of('')).search;
		if (DECKS.route.is(id)) decks = keep('q', 'sort', 'view');
		else if (SLIDES.route.is(id)) slides = keep('q', 'sort', 'from');
		else if (id === FINALS) finals = keep('q');
	});

	provideToolbarViews(() => {
		const name = workspace();
		const links = [DECKS, SLIDES].map((item) => {
			const search = space === name ? (item === SLIDES ? slides : decks) : '';
			return {
				label: item.label + ' 보기',
				current: item.route.is(page.route.id),
				href: name ? resolve(`${item.route.workspace.id}${search}`, { name }) : resolve(`${item.route.live.id}${search}`)
			};
		});
		if (!name) links.push({ label: '최종본', current: page.route.id === FINALS, href: resolve(`${FINALS}${finals}`) });
		return { label: '덱 보기 방식', links };
	});
	return { get decks() { return space === workspace() ? decks : ''; } };
}
