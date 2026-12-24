<!--
	작업 공간의 덱 목록 화면. 덱 목록, 알림, 발표 주소, 첫 자리 그림은 모두 그 작업 공간의 주소다. 작업 공간이 바뀌면 목록 화면을 새로 그린다. 목록의 꼴과 거르개의 글은 주소의 보기 상태이고,
	이동은 그 작업 공간의 이 페이지 주소로 짓는다. 세대 id 와 작업 공간의 이름은 레이아웃 값에서 온다
-->
<script lang="ts">
	import { getAbortSignal } from 'svelte';
	import { goto } from '$app/navigation';
	import { createDeckFile, deckIdIssue, deleteDeckFile, restoreDeckFile } from '../../../../../slices/deck-editing/index.ts';
	import { resolve } from '$app/paths';
	import { SourcedDeckList } from '../../../../../slices/deck-catalog/index.ts';
	import { createViewState } from '../../../../../slices/hub-shell/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const name = $derived(data.workspace.name);
	const scope = $derived({ workspace: name, signal: getAbortSignal() });
	const view = createViewState((search, options) => goto(resolve(`/(hub)/w/[name]/decks${search}`, { name: data.workspace.name }), options));
</script>

<svelte:head>
	<title>덱 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<SourcedDeckList
	listUrl={resolve('/w/[name]/decks.json', { name: data.workspace.name })}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })}
	creation={{
		workspace: scope.workspace,
		deckIdIssue,
		createDeckFile: (input) => createDeckFile({ ...input, signal: scope.signal }),
		openEditor: (id) => goto(resolve('/(hub)/w/[name]/decks/[id]/edit', { name: data.workspace.name, id }))
	}}
	removal={{ deleteDeckFile, restoreDeckFile, openList: () => goto(resolve('/(hub)/w/[name]/decks', { name: scope.workspace })) }}
	presentUrl={(id) => resolve('/w/[name]/decks/[id]/present', { name: data.workspace.name, id })}
	firstThumbnail={(id) => resolve('/w/[name]/decks/[id]/thumbnails/[stop]', { stop: '0', name: data.workspace.name, id })}
	{view}
	generation={data.generation.id}
/>
