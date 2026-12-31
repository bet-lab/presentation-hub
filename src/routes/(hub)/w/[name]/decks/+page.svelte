<!--
	작업 공간의 덱 목록 화면. 덱 목록, 알림, 발표 주소, 첫 자리 그림은 모두 그 작업 공간의 주소다. 작업 공간이 바뀌면 목록 화면을 새로 그린다. 목록의 꼴과 거르개의 글은 주소의 보기 상태이고,
	이동은 그 작업 공간의 이 페이지 주소로 짓는다. 세대 id 와 작업 공간의 이름은 레이아웃 값에서 온다
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { createDeckFile, deckIdIssue, deleteDeckFile, restoreDeckFile } from '../../../../../slices/deck-editing/index.ts';
	import { resolve } from '$app/paths';
	import { SourcedDeckList } from '../../../../../slices/deck-catalog/index.ts';
	import { createViewState } from '../../../../../slices/hub-shell/index.ts';
	import { themeLanguages } from '../../../../../slices/themes/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** 만들기와 삭제, 되돌리기는 화면을 떠나도 잇는다. 서버가 후보를 검사하는 시간까지 기다린다. */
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
	const view = createViewState((search, options) => goto(resolve(`/(hub)/w/[name]/decks${search}`, { name: data.workspace.name }), options));
</script>

<svelte:head>
	<title>덱 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<SourcedDeckList
	listUrl={resolve('/w/[name]/decks.json', { name: data.workspace.name })}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })}
	themesUrl={resolve('/api/w/[name]/themes', { name: data.workspace.name })}
	removedUrl={resolve('/api/w/[name]/removed-decks', { name: data.workspace.name })}
	creation={{
		workspace: place.name,
		languages: themeLanguages,
		deckIdIssue,
		createDeckFile: (input) => createDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
		openEditor: place.openEditor,
		openList: place.openList
	}}
	removal={{
		deleteDeckFile: (input) => deleteDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
		restoreDeckFile: (input) => restoreDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
		openList: place.openList
	}}
	presentUrl={(id) => resolve('/w/[name]/decks/[id]/present', { name: data.workspace.name, id })}
	fileUrls={{
		made: (id) => resolve('/w/[name]/decks/[id]/export', { name: data.workspace.name, id }),
		stops: (id) => resolve('/w/[name]/decks/[id]/stops', { name: data.workspace.name, id })
	}}
	firstThumbnail={(id) => resolve('/w/[name]/decks/[id]/thumbnails/[stop]', { stop: '0', name: data.workspace.name, id })}
	{view}
	rememberedForm={data.form}
	generation={data.generation.id}
/>
