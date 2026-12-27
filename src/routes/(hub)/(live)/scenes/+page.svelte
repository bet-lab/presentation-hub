<!-- 장면 화면. 고른 장면은 주소의 보기 상태이고, 이동은 이 페이지의 경로 이름으로 짓는다. 틀이 아는 세대 id 는 레이아웃 값에서 온다 -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createViewState } from '../../../../slices/hub-shell/index.ts';
	import { keepDrafts } from '../../../../slices/references/index.ts';
	import { SceneRequest } from '../../../../slices/requests/index.ts';
	import { SceneList } from '../../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const view = createViewState((search, options) => goto(resolve(`/(hub)/(live)/scenes${search}`), options));
</script>

<svelte:head>
	<title>슬라이드 · 발표 허브</title>
</svelte:head>

<SceneList
	stage={data.stage}
	generation={data.generation.id}
	{view}
	eventsUrl={resolve('/events')}
	deckPages={{ list: resolve('/decks.json'), edit: (id) => resolve('/(hub)/(live)/decks/[id]/edit', { id }) }}
	request={{ Compose: SceneRequest, workspace: null, keepDrafts }}
/>
