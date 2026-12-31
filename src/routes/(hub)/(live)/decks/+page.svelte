<!-- 덱 목록 화면. 목록의 꼴과 거르개의 글은 주소의 보기 상태이고, 이동은 이 페이지의 경로 이름으로 짓는다. 세대 id 는 레이아웃 값에서 온다 -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { createDeckFile, deckIdIssue, deleteDeckFile, renameDeckFile, restoreDeckFile } from '../../../../slices/deck-editing/index.ts';
	import { resolve } from '$app/paths';
	import { LiveDeckList } from '../../../../slices/deck-catalog/index.ts';
	import { createViewState, currentGeneration, currentWriteState } from '../../../../slices/hub-shell/index.ts';
	import { themeLanguages } from '../../../../slices/themes/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** 만들기와 삭제, 되돌리기는 화면을 떠나도 잇는다. 서버가 후보를 검사하는 시간까지 기다린다. */
	const CHECK_MS = 5 * 60_000;
	const summary = currentGeneration();
	const writes = currentWriteState();

	const view = createViewState((search, options) => goto(resolve(`/(hub)/(live)/decks${search}`), options));
</script>

<svelte:head>
	<title>덱 · 발표 허브</title>
</svelte:head>

<LiveDeckList
	{summary}
	writeStopped={writes.stopped}
	onWriteReconnect={writes.reconnect}
	listUrl={resolve('/decks.json')}
	eventsUrl={resolve('/events')}
	themesUrl={resolve('/api/themes')}
	removedUrl={resolve('/api/removed-decks')}
	creation={{
		languages: themeLanguages,
		deckIdIssue,
		createDeckFile: (input) => createDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
		openEditor: (id) => goto(resolve('/(hub)/(live)/decks/[id]/edit', { id })),
		openList: () => goto(resolve('/(hub)/(live)/decks'))
	}}
	removal={{
		deleteDeckFile: (input) => deleteDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
		restoreDeckFile: (input) => restoreDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }),
		openList: () => goto(resolve('/(hub)/(live)/decks'))
	}}
	renaming={{ renameDeckFile: (input) => renameDeckFile({ ...input, signal: AbortSignal.timeout(CHECK_MS) }) }}
	presentUrl={(id) => resolve('/decks/[id]/present', { id })}
	fileUrls={{
		baked: (id) => resolve('/decks/[id]/offline', { id }),
		made: (id) => resolve('/decks/[id]/export', { id }),
		stops: (id) => resolve('/decks/[id]/stops', { id })
	}}
	firstThumbnail={(id) => resolve('/decks/[id]/thumbnails/[stop]', { stop: '0', id })}
	{view}
	rememberedForm={data.form}
/>
