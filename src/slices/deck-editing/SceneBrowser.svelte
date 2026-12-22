<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { afterSelection, insertScene, matchesSearch } from './segment-list.client.ts';
	import SceneChoice from './SceneChoice.svelte';

	let { view, actions, close, inserted }: EditorPart & { close?(): void; inserted?(): void } = $props();
	const heading = $props.id();
	let search = $state<HTMLInputElement | null>(null);
	let filter = $state('');
	const scenes = $derived(view.generation.sceneMetas.scenes.filter(({ id }) => Object.hasOwn(view.previews, id)));
	const visible = $derived(scenes.filter(({ id, name }) => matchesSearch(filter, name, id)));

	export function focusSearch() {
		search?.focus();
	}

	function choose(id: string) {
		const current = actions.current();
		if (insertScene({ view: current, actions }, id, afterSelection(current))) inserted?.();
	}
</script>

<section class="browser min-w-0 bg-background p-3" class:compact={!!close} aria-labelledby={heading} data-scene-browser>
	<div class="mb-2 flex items-center justify-between gap-2">
		<h2 id={heading} class="font-semibold">장면 넣기</h2>
		{#if close}
			<Button variant="ghost" size="icon-sm" aria-label="장면 목록 닫기" onclick={close}><X aria-hidden="true" /></Button>
		{/if}
	</div>
	<Input type="search" aria-label="장면 검색" placeholder="장면 검색" bind:value={filter} bind:ref={search} />
	{#if !view.writable}
		<p class="py-2 text-muted-foreground">읽기 전용 덱입니다.</p>
	{/if}
	<ul class="mt-2" aria-label="넣을 장면">
		{#each visible as scene (scene.id)}
			{@const id = scene.id}
			{#snippet label()}
				<span class="min-w-0">
					<span class="block truncate font-medium">{scene.name}</span>
					<span class="block truncate text-2xs text-muted-foreground">{id}</span>
				</span>
			{/snippet}
			<li>
				{#if close}
					<SceneChoice {id} disabled={!view.writable} choose={() => choose(id)}>{@render label()}</SceneChoice>
				{:else}
					<button type="button" class="block w-full rounded-md border p-3 text-left hover:bg-accent focus-visible:ring-2 disabled:opacity-60"
						data-scene-id={id} disabled={!view.writable} onclick={() => choose(id)}>
						{@render label()}
					</button>
				{/if}
			</li>
		{:else}
			<li class="p-2 text-muted-foreground">{scenes.length ? '검색에 맞는 장면이 없습니다.' : '넣을 수 있는 장면이 없습니다.'}</li>
		{/each}
	</ul>
</section>

<style>
	.browser { width: 100%; max-height: 100%; overflow: auto; }
	.browser:not(.compact) ul { display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr)); }
	.browser.compact { border-bottom: 1px solid var(--border); max-height: min(17rem, 38dvh); }
	.compact ul { max-height: min(10rem, 21dvh); overflow-y: auto; }
</style>
