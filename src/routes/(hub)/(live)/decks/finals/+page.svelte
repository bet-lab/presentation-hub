<!-- 최종본 목록 화면. 검색의 글은 주소의 보기 상태이고, 이동은 이 페이지의 경로 이름으로 짓는다 -->
<script lang="ts">
	import { getAbortSignal } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { FinalList } from '../../../../../slices/deck-catalog/index.ts';
	import { createDeckFile, deckIdIssue } from '../../../../../slices/deck-editing/index.ts';
	import { createViewState } from '../../../../../slices/hub-shell/index.ts';
	import { themeLanguages } from '../../../../../slices/themes/index.ts';

	const scope = $derived({ signal: getAbortSignal() });
	const openFinals = () => goto(resolve('/(hub)/(live)/decks/finals'));
	const view = createViewState((search, options) => goto(resolve(`/(hub)/(live)/decks/finals${search}`), options));
</script>

<svelte:head>
	<title>최종본 · 발표 허브</title>
</svelte:head>

<FinalList
	eventsUrl={resolve('/events')}
	creation={{
		languages: themeLanguages,
		deckIdIssue,
		createDeckFile: (input) => createDeckFile({ ...input, signal: scope.signal }),
		openEditor: (id) => goto(resolve('/(hub)/(live)/decks/[id]/edit', { id })),
		openList: openFinals
	}}
	{view}
	{openFinals}
/>
