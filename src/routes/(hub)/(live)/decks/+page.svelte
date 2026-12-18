<!-- 덱 목록 화면. 목록의 꼴과 거르개의 글은 주소의 보기 상태이고, 이동은 이 페이지의 경로 이름으로 짓는다. 세대 id 는 레이아웃 값에서 온다 -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { DeckList } from '../../../../slices/deck-catalog/index.ts';
	import { createViewState } from '../../../../slices/hub-shell/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const view = createViewState((search, options) => goto(resolve(`/(hub)/(live)/decks${search}`), options));
</script>

<svelte:head>
	<title>덱 · 발표 허브</title>
</svelte:head>

<DeckList
	listUrl={resolve('/decks.json')}
	eventsUrl={resolve('/events')}
	presentUrl={(id) => resolve('/decks/[id]/present', { id })}
	cardUrl={(id) => resolve('/decks/[id]/card', { id })}
	playerLimit={data.playerLimit}
	{view}
	generation={data.generation.id}
/>
