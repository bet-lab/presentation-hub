<!--
	작업 공간의 장면 화면. 빌드 알림은 그 작업 공간의 것을 구독한다. 작업 공간이 바뀌면 장면 화면을 새로 그린다. 고른 장면은 주소의 보기 상태이고, 이동은 그 작업 공간의 이 페이지 주소로 짓는다.
	틀이 아는 세대 id 와 작업 공간의 이름은 레이아웃 값에서 온다
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createViewState } from '../../../../../slices/hub-shell/index.ts';
	import { keepDrafts } from '../../../../../slices/references/index.ts';
	import { SceneRequest } from '../../../../../slices/requests/index.ts';
	import { SourcedSceneList } from '../../../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const view = createViewState((search, options) => goto(resolve(`/(hub)/w/[name]/scenes${search}`, { name: data.workspace.name }), options));
</script>

<svelte:head>
	<title>슬라이드 코드 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<SourcedSceneList
	stage={data.stage}
	generation={data.generation.id}
	{view}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })}
	deckPages={{
		list: resolve('/w/[name]/decks.json', { name: data.workspace.name }),
		edit: (id) => resolve('/(hub)/w/[name]/decks/[id]/edit', { name: data.workspace.name, id })
	}}
	request={{ Compose: SceneRequest, workspace: data.workspace.name, keepDrafts }}
/>
