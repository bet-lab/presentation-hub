<!--
	모든 덱의 슬라이드 화면. 찾는 말과 볼 덱, 차례는 주소의 보기 상태이고, 이동은 이 페이지의 경로 이름으로 짓는다. 어느 덱에도 없는 슬라이드는
	마지막 덱 아래에 둔다.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { DeckOfSlides } from '../../../../slices/deck-catalog/index.ts';
	import { createDeckFile, deckIdIssue, provideThemeLanguages, SlideList } from '../../../../slices/deck-editing/index.ts';
	import { createSlideView } from '../../../../slices/hub-shell/index.ts';
	import { openEvents } from '../../../../slices/references/index.ts';
	import { themeLanguages } from '../../../../slices/themes/index.ts';
	import { UnusedScenes } from '../../../../slices/scene-catalog/index.ts';

	/** 새 덱 만들기는 화면을 떠나도 잇는다. 서버가 후보를 검사하는 시간까지 기다린다. */
	const CHECK_MS = 5 * 60_000;
	const view = createSlideView((search, options) => goto(resolve(`/(hub)/(live)/slides${search}`), options));
	/** 위의 화면이 모든 덱을 보이는 중이다. 덱에 없는 슬라이드는 그때만 보인다. */
	let whole = $state(false);
	provideThemeLanguages(themeLanguages);
</script>

<svelte:head>
	<title>슬라이드 · 발표 허브</title>
</svelte:head>

<SlideList
	listUrl={resolve('/slides.json')}
	eventsUrl={resolve('/events')}
	accessUrl={resolve('/api/access')}
	{openEvents}
	{view}
	bind:whole
	newDeck={{
		Dialog: DeckOfSlides,
		themesUrl: resolve('/api/themes'),
		ports: {
			languages: themeLanguages,
			deckIdIssue,
			createDeckFile: (input) => createDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
			openEditor: (id) => goto(resolve('/(hub)/(live)/decks/[id]/edit', { id })),
			openList: () => goto(resolve('/(hub)/(live)/decks'))
		}
	}}
/>

<UnusedScenes
	listUrl={resolve('/api/scenes/unused')}
	removalUrl={resolve('/api/scenes/removals')}
	eventsUrl={resolve('/events')}
	{openEvents}
	{whole}
	picture={(id, tag, width) => resolve(`/scenes/[id]/thumbnail?revision=${encodeURIComponent(tag)}&width=${width}`, { id })}
/>
