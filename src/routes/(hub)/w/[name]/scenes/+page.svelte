<!--
	작업 공간의 장면 화면. 빌드 알림은 그 작업 공간의 것을 구독한다. 고른 장면은 주소의 보기 상태이고, 이동은 그 작업 공간의 이 페이지 주소로 짓는다.
	틀이 아는 세대 id 와 작업 공간의 이름은 레이아웃 값에서 온다
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createViewState } from '../../../../../slices/hub-shell/index.ts';
	import { SceneList } from '../../../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const view = createViewState((search, options) => goto(resolve(`/(hub)/w/[name]/scenes${search}`, { name: data.workspace.name }), options));
</script>

<svelte:head>
	<title>장면 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<SceneList
	stage={data.stage}
	generation={data.generation.id}
	{view}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })}
/>
