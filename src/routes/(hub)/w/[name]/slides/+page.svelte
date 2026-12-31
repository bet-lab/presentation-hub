<!--
	작업 공간의 모든 덱의 슬라이드 화면. 목록과 알림, 새 덱은 모두 그 작업 공간의 주소다. 작업 공간이 바뀌면 화면을 새로 그린다.
	찾는 말과 볼 덱, 차례는 주소의 보기 상태이고, 이동은 그 작업 공간의 이 페이지 주소로 짓는다
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { DeckOfSlides } from '../../../../../slices/deck-catalog/index.ts';
	import { createDeckFile, deckIdIssue, provideThemeLanguages, SlideList } from '../../../../../slices/deck-editing/index.ts';
	import { createSlideView } from '../../../../../slices/hub-shell/index.ts';
	import { openEvents } from '../../../../../slices/references/index.ts';
	import { themeLanguages } from '../../../../../slices/themes/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** 새 덱 만들기는 화면을 떠나도 잇는다. 서버가 후보를 검사하는 시간까지 기다린다. */
	const CHECK_MS = 5 * 60_000;

	/** 알림은 화면을 떠난 뒤에도 부르므로 이름을 먼저 정해 둔다. */
	const place = $derived.by(() => {
		const { name } = data.workspace;
		return {
			name,
			openList: () => goto(resolve('/(hub)/w/[name]/decks', { name })),
			openEditor: (id: string) => goto(resolve('/(hub)/w/[name]/decks/[id]/edit', { name, id }))
		};
	});
	const view = createSlideView((search, options) => goto(resolve(`/(hub)/w/[name]/slides${search}`, { name: data.workspace.name }), options));
	provideThemeLanguages(themeLanguages);
</script>

<svelte:head>
	<title>슬라이드 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<SlideList
	workspace={place.name}
	listUrl={resolve('/w/[name]/slides.json', { name: place.name })}
	eventsUrl={resolve('/w/[name]/events', { name: place.name })}
	accessUrl={resolve('/api/w/[name]/access', { name: place.name })}
	{openEvents}
	{view}
	newDeck={{
		Dialog: DeckOfSlides,
		themesUrl: resolve('/api/w/[name]/themes', { name: place.name }),
		ports: {
			workspace: place.name,
			languages: themeLanguages,
			deckIdIssue,
			createDeckFile: (input) => createDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
			openEditor: place.openEditor,
			openList: place.openList
		}
	}}
/>
