<!-- 버전이 있는 슬라이드의 목록. 좁은 화면에서는 고르는 칸 하나로 바뀐다. -->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { EditorView } from './editor.client.ts';
	import type { Row } from './segment-list.client.ts';
	import PictureRetry from './PictureRetry.svelte';
	import SlidePicture from './SlidePicture.svelte';
	import type { TakeMarking } from './take-marks.svelte.ts';
	import { shotOf, undrawable, usedTake } from './take-view.client.ts';

	let { view, rows, now, marks, choose }: { view: EditorView; rows: Row[]; now: string | undefined; marks: TakeMarking; choose(id: string): void } = $props();
	const gone = (id: string) => marks.plan?.rows.get(id)?.gone.length ?? 0;
	let nav = $state<HTMLElement>();
	const shots = $derived(rows.map(({ segment }) => {
		const used = usedTake(segment);
		return used && undrawable(view, segment, used) === null ? shotOf(view, segment, used) : null;
	}));

	// 처음에는 고른 줄을 가운데에 두고, 그 뒤에는 보일 만큼만 굴린다.
	let shown = false;
	$effect(() => {
		if (!now) return;
		void tick().then(() => {
			const line = untrack(() => nav)?.querySelector('[aria-current="true"]');
			if (line?.checkVisibility()) line.scrollIntoView({ block: shown ? 'nearest' : 'center' });
			shown = true;
		});
	});
</script>

<nav bind:this={nav} class="slides border-r bg-background" data-list-scroll aria-label="버전이 있는 슬라이드">
	<select class="picker h-11 w-full rounded-md border bg-background px-2" aria-label="슬라이드" value={now} onchange={(event) => choose(event.currentTarget.value)}>
		{#each rows as { id, index, title, segment } (id)}<option value={id}>{index + 1}. {title} (버전 {segment.takes?.length}){gone(id) ? ` · ${gone(id)}개 삭제` : ''}</option>{/each}
	</select>
	<PictureRetry {shots} />
	<ul>
		{#each rows as { id, index, title, segment }, at (id)}
			<li>
				<button type="button" class="slide flex w-full items-center gap-2.5 border-b px-3 py-2 text-left" data-take-row={id}
					aria-current={id === now ? 'true' : undefined} onclick={() => choose(id)}>
					<span class="w-5 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">{index + 1}</span>
					<span class="w-28 shrink-0"><SlidePicture shot={shots[at]} canvas={view.deck.canvas} /></span>
					<span class="grid min-w-0 flex-1">
						<span class="truncate font-medium">{title}</span>
						<span class="flex gap-1.5 text-2xs text-muted-foreground">
							<span class="truncate">{usedTake(segment)?.name}</span><span class="shrink-0 tabular-nums">· {segment.takes?.length}개</span>
							{#if gone(id)}<span class="ml-auto shrink-0 font-semibold text-destructive tabular-nums">{gone(id)}개 삭제</span>{/if}
						</span>
					</span>
				</button>
			</li>
		{/each}
	</ul>
</nav>

<style>
	.slides { overflow: auto; }
	.picker { display: none; }
	.slide[aria-current='true'] { background: color-mix(in srgb, var(--selected) 12%, var(--background)); }
	.slide:hover:not([aria-current='true']) { background: var(--accent); }
	.slide:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
	@container versions (width < 57rem) {
		.slides { border-right: 0; border-bottom: 1px solid var(--border); padding: 0.5rem 0.75rem; }
		ul { display: none; }
		.picker { display: block; }
	}
</style>
