<!-- 관리 창과 비교 화면이 같은 판에서 읽은 덱·슬라이드·파일을 보인다. -->
<script lang="ts">
	import File from '@lucide/svelte/icons/file';
	import type { ExperimentScope } from './experiment-scope.wire.ts';

	let { changes, display = 'summary' }: {
		changes: ExperimentScope;
		display?: 'summary' | 'bar' | 'confirm' | 'settings';
	} = $props();
	const { decks, files, setup, blocks } = $derived(changes);
	const slides = $derived(decks.reduce((count, deck) => count + deck.segments.length, 0));
	const other = $derived(files.filter((path) => !setup.some((file) => file === path)));
	const conflict = $derived(blocks.some(({ code }) => code === 'both' || code === 'conflict' || code === 'catchup'));
	const setupOnly = $derived(!other.length && !!setup.length);
	const confirmed = $derived(decks.map((deck) => ({
		...deck,
		kept: deck.segments.flatMap(({ next }) => next?.number ?? []),
		removed: deck.segments.flatMap(({ now, next }) => now && !next ? now.number : [])
	})));
	const reason = {
		'.gitignore': '작업 폴더와 로컬 링크를 저장 대상에서 제외합니다.',
		'tsconfig.json': '편집기의 타입 검사와 로컬 링크를 설정합니다.'
	};
</script>

{#snippet settings()}
	<ul class="min-w-0 divide-y text-xs" aria-label="자동 설정 파일">
		{#each setup as file (file)}
			<li class="flex gap-2 py-2">
				<File class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
				<div class="min-w-0">
					<code class="font-medium">{file}</code>
					<p class="mt-1 text-muted-foreground">{reason[file]}</p>
				</div>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet automatic()}
	{#if setup.length}
		<details class="text-xs" data-setup>
			<summary class="min-h-11 cursor-pointer content-center font-medium text-muted-foreground hover:text-foreground">자동 설정 파일 {setup.length}개 보기</summary>
			{@render settings()}
		</details>
	{/if}
{/snippet}

{#if display === 'settings'}
	{@render automatic()}
{:else if display === 'bar'}
	<p class="text-xs font-medium break-keep" data-scope>실험 전체 · 덱 {decks.length}개 · 슬라이드 {slides}장 · 파일 {files.length}개{#if setup.length} (자동 설정 {setup.length}개 포함){/if}</p>
{:else}
	<div class="grid min-w-0 gap-3 break-keep wrap-anywhere" data-scope>
		{#if display === 'summary'}
			<div class="space-y-1">
				<h3 class="text-base font-semibold">
					{#if conflict}라이브와 실험의 변경이 겹칩니다
					{:else if blocks.length}지금은 합칠 수 없습니다
					{:else if setupOnly}자동 설정만 추가되었습니다
					{:else if !other.length}라이브에 반영할 변경이 없습니다
					{:else if slides}슬라이드 {slides}장이 바뀌었습니다
					{:else}파일 {other.length}개가 바뀌었습니다{/if}
				</h3>
				{#if !blocks.length}
					<p class="text-xs text-muted-foreground">
						{#if setupOnly}직접 수정한 내용이 없어 지금은 합칠 필요가 없습니다.
						{:else if !other.length}실험에서 내용을 수정하면 이곳에서 확인할 수 있습니다.
						{:else}실험 전체를 합치면 파일 {files.length}개가 반영됩니다.{#if setup.length} 자동 설정 {setup.length}개도 포함됩니다.{/if}{/if}
					</p>
				{/if}
			</div>
		{/if}
		<dl class="grid grid-cols-3 divide-x rounded-md border py-3 text-xs tabular-nums">
			{#each [['수정한 덱', decks.length + '개'], ['슬라이드', slides + '장'], ['자동 설정', setup.length + '개']] as [label, count] (label)}
				<div class="px-2 sm:px-3"><dt class="text-muted-foreground">{label}</dt><dd class="mt-1 text-base font-semibold">{count}</dd></div>
			{/each}
		</dl>
		{#if display === 'confirm'}
			{#if decks.length}
				<ul class="divide-y" aria-label="반영할 덱">
					{#each confirmed as deck (deck.id)}
						<li class="py-1">
							<strong class="font-medium">{deck.title}</strong>
							{#if deck.kind === 'removed'}<strong class="text-destructive">덱 삭제</strong>
							{:else if deck.kind === 'added'}<span>덱 추가</span>
							{:else if deck.settings.length}<span class="text-xs">덱 설정 {deck.settings.length}개 변경</span>{/if}
							{#if deck.kept.length}<p class="text-xs text-muted-foreground">슬라이드 {deck.kept.join(', ')}번</p>{/if}
							{#if deck.removed.length}<p class="text-xs text-destructive">삭제할 슬라이드 {deck.removed.join(', ')}번</p>{/if}
						</li>
					{/each}
				</ul>
			{/if}
			<h3 class="font-semibold">반영할 파일 {files.length}개</h3>
			<ul class="divide-y text-xs">{#each other as path (path)}<li class="py-1"><code>{path}</code></li>{/each}</ul>
			{#if setup.length}<p class="text-xs font-semibold">자동 설정 {setup.length}개 포함</p>{@render settings()}{/if}
		{:else}
			{#if other.length}
				<details class="text-xs">
					<summary class="min-h-11 cursor-pointer content-center font-medium text-muted-foreground hover:text-foreground">변경 파일 {other.length}개 보기</summary>
					<ul class="divide-y">{#each other as path (path)}<li class="py-1"><code>{path}</code></li>{/each}</ul>
				</details>
			{/if}
			{@render automatic()}
		{/if}
	</div>
{/if}
