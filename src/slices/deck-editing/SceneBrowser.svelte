<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { columnsIn, sceneShot, stepCell } from './scene-choice.client.ts';
	import { afterSelection, insertScene, matchesSearch } from './segment-list.client.ts';
	import SceneCell from './SceneCell.svelte';
	import SceneChoice from './SceneChoice.svelte';

	let { view, actions, close, inserted }: EditorPart & { close?(): void; inserted?(): void } = $props();
	const heading = $props.id();
	let search = $state<HTMLInputElement | null>(null);
	let grid: HTMLUListElement;
	let filter = $state('');
	/** 방향키로 온 칸. Tab은 칸마다 서지 않고 여기 하나에만 선다 */
	let stood = $state<string | null>(null);
	const scenes = $derived(view.generation.sceneMetas.scenes.filter(({ id }) => Object.hasOwn(view.previews, id)));
	const visible = $derived(scenes.filter(({ id, name }) => matchesSearch(filter, name, id)));
	const stop = $derived(visible.some(({ id }) => id === stood) ? stood : visible[0]?.id);
	const Choice = $derived(close ? SceneChoice : SceneCell);

	export function focusSearch() {
		search?.focus();
	}

	function choose(id: string) {
		const current = actions.current();
		if (insertScene({ view: current, actions }, id, afterSelection(current))) inserted?.();
	}

	const cells = () => Array.from(grid.querySelectorAll<HTMLElement>('[data-scene-id]'));
	const plain = (event: KeyboardEvent) =>
		!(event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);

	/** 찾는 말을 적었을 때만 Enter가 첫 결과를 넣는다. 빈 칸에서 누른 Enter로 엉뚱한 장면이 들어가지 않는다. */
	function searchKey(event: KeyboardEvent) {
		if (!plain(event)) return;
		if (event.key === 'ArrowDown' && visible.length) cells()[0]?.focus();
		else if (event.key === 'Enter' && !event.repeat && filter.trim() && visible.length && view.writable) choose(visible[0].id);
		else return;
		event.preventDefault();
	}

	function cellKey(event: KeyboardEvent, at: number) {
		if (!plain(event)) return;
		const all = cells();
		const next = stepCell({ count: all.length, columns: columnsIn(all.map((cell) => cell.getBoundingClientRect().top)), at }, event.key);
		if (next === null) return;
		event.preventDefault();
		event.stopPropagation();
		if (next === 'search') search?.focus();
		else all[next]?.focus();
	}
</script>

<section class="browser min-w-0 bg-background p-3" class:compact={!!close} class:typed={!!filter.trim()} aria-labelledby={heading} data-scene-browser>
	<div class="mb-2 flex items-center justify-between gap-2">
		<h2 id={heading} class="font-semibold">슬라이드 추가</h2>
		{#if close}
			<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:size-11" aria-label="장면 목록 닫기" onclick={close}><X aria-hidden="true" /></Button>
		{/if}
	</div>
	<Input type="search" class="shrink-0" aria-label="추가할 슬라이드 검색" placeholder="추가할 슬라이드 검색" bind:value={filter} bind:ref={search} onkeydown={searchKey} />
	{#if view.readOnly}
		<p class="py-2 text-muted-foreground">읽기 전용 덱입니다.</p>
	{/if}
	<ul class="mt-2" aria-label="넣을 장면" bind:this={grid}>
		{#each visible as scene, at (scene.id)}
			<li class="min-w-0">
				<Choice {scene} shot={sceneShot(view, scene.id)} disabled={!view.writable} tabindex={scene.id === stop ? 0 : -1}
					onclick={() => choose(scene.id)} onkeydown={(event) => cellKey(event, at)} onfocus={() => { stood = scene.id; }} />
			</li>
		{:else}
			<li class="col-span-full p-2 text-muted-foreground">{scenes.length ? '검색에 맞는 장면이 없습니다.' : '넣을 수 있는 장면이 없습니다.'}</li>
		{/each}
	</ul>
</section>

<style>
	.browser { container-type: inline-size; width: 100%; max-height: 100%; overflow: auto; }
	/* 칸의 안쪽 여백만큼 밀어 그림의 옆선을 검색 칸에 맞춘다. */
	ul { display: grid; gap: 0.25rem; margin-inline: -0.25rem; grid-template-columns: repeat(auto-fill, minmax(min(9rem, 100%), 1fr)); }
	/* 두 열로 네 줄쯤 보이고 다음 줄이 조금 걸친다. 장면을 끌어 놓을 구간 목록이 아래에 남는다. */
	.browser.compact { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 0; border-bottom: 1px solid var(--border); max-height: 56dvh; }
	.compact ul { min-height: 0; padding-bottom: 0.5rem; overflow-y: auto; overscroll-behavior: contain; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	@container (min-width: 26rem) { .compact ul { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	/* 검색 칸에서 Enter를 누르면 넣을 장면 */
	.typed:has(:global(input:focus)) li:first-child :global([data-scene-id]:not(:disabled)) { background: var(--accent); }
</style>
