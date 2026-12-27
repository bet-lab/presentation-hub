<!-- 모든 덱의 슬라이드 화면. 찾는 말과 볼 덱, 차례는 주소의 보기 상태이고, 이동은 이 페이지의 경로 이름으로 짓는다 -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { DeckOfSlides } from '../../../../slices/deck-catalog/index.ts';
	import { createDeckFile, deckIdIssue, SlideList } from '../../../../slices/deck-editing/index.ts';
	import { createViewState } from '../../../../slices/hub-shell/index.ts';
	import { openEvents } from '../../../../slices/references/index.ts';

	/** 새 덱 만들기는 화면을 떠나도 잇는다. 서버가 후보를 검사하는 시간까지 기다린다. */
	const CHECK_MS = 120_000;
	const view = createViewState((search, options) => goto(resolve(`/(hub)/(live)/slides${search}`), options));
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
	newDeck={{
		Dialog: DeckOfSlides,
		themesUrl: resolve('/api/themes'),
		ports: {
			deckIdIssue,
			createDeckFile: (input) => createDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
			openEditor: (id) => goto(resolve('/(hub)/(live)/decks/[id]/edit', { id })),
			openList: () => goto(resolve('/(hub)/(live)/decks'))
		}
	}}
/>
