<script lang="ts">
	/** 다른 덱의 슬라이드를 그림으로 보고 여러 장 고른다. 누르면 고르고, 다시 누르면 푼다. Shift를 누르면 이어서 고른다. */
	import { tick } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { DeckJson } from './format.wire.ts';
	import PictureRetry from './PictureRetry.svelte';
	import { columnsIn, stepCell } from './scene-choice.client.ts';
	import type { Source } from './segment-import.svelte.ts';
	import { segmentRows } from './segment-list.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import { shotOf } from './take-view.client.ts';

	let { view, source, again }: Pick<EditorPart, 'view'> & {
		source: Source;
		/** 읽지 못한 덱을 다시 읽는다 */
		again(): void;
	} = $props();
	let grid = $state<HTMLUListElement>();
	/** 초점이 마지막으로 있던 칸. Tab은 격자에서 이 칸 하나에만 선다. 다른 덱에도 같은 id가 있을 수 있어 덱과 함께 적는다 */
	let stood = $state.raw<{ deck: DeckJson; id: string } | null>(null);
	const deck = $derived(source.deck);
	const rows = $derived(deck ? segmentRows({ deck, generation: view.generation }).rows : []);
	const shots = $derived(rows.map(({ missing, segment }) => deck && !missing ? shotOf({ deck, generation: view.generation, stored: { deck }, workspace: view.workspace }, segment) : null));
	const stop = $derived(stood && stood.deck === deck && rows.some(({ id }) => id === stood?.id) ? stood.id : rows[0]?.id);

	/** 첫 장을 고르면 아래에 안내가 끼어들어 격자가 줄어든다. 고른 칸이 그 뒤로 숨지 않게 한다. */
	async function pick(cell: HTMLElement, id: string, from: string | null) {
		// Safari는 누른 단추에 초점을 주지 않는다. 이어서 방향키를 쓰거나 화면을 돌려도 이 칸에 있게 한다.
		cell.focus({ preventScroll: true });
		source.pick(id, from);
		await tick();
		cell.scrollIntoView({ block: 'nearest' });
	}

	function key(event: KeyboardEvent, at: number) {
		if (!grid || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
		const cells = [...grid.querySelectorAll('button')];
		const next = stepCell({ count: cells.length, columns: columnsIn(cells.map((cell) => cell.getBoundingClientRect().top)), at }, event.key);
		if (next === null) return;
		event.preventDefault();
		// 첫 줄에서 위로 가도 검색 칸이 없어 그대로 있는다.
		if (next === 'search') return;
		cells[next]?.focus();
		if (event.shiftKey && rows[next]) void pick(cells[next], rows[next].id, rows[at]?.id ?? null);
	}
</script>

{#if deck && rows.length}
	<PictureRetry {shots} after={() => grid?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()} />
	<ul class="slides" aria-label={deck.title + '의 슬라이드'} style:--shape={deck.canvas.w / deck.canvas.h} bind:this={grid}>
		{#each rows as { id, index, title, scene }, at (id)}
			{@const on = source.picked.includes(id)}
			<li class="min-w-0">
				<button type="button" class="cell" data-source-slide={id} aria-pressed={on} tabindex={id === stop ? 0 : -1} title={title + ' · ' + scene}
					onclick={(event) => void pick(event.currentTarget, id, event.shiftKey ? source.anchor : null)} onkeydown={(event) => key(event, at)} onfocus={() => { stood = { deck, id }; }}>
					<span class="shot">
						<SlidePicture shot={shots[at] ?? null} canvas={deck.canvas} ahead={false} />
						<span class="tick" aria-hidden="true">{#if on}<Check size={12} strokeWidth={3} />{/if}</span>
					</span>
					<span class="flex min-w-0 gap-1.5">
						<span class="shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
						<span class="truncate font-medium">{title}</span>
					</span>
				</button>
			</li>
		{/each}
	</ul>
{:else if source.at && source.failed}
	<p class="p-2 text-muted-foreground" role="alert">이 덱을 읽지 못했습니다.
		<Button variant="outline" size="sm" onclick={again}>다시 읽기</Button></p>
{:else}
	<p class="p-2 text-muted-foreground" role="status">{deck ? '이 덱에는 슬라이드가 없습니다.' : source.at ? '슬라이드를 읽는 중입니다.' : ''}</p>
{/if}

<style>
	/* 고른 테두리는 그림의 바깥에 그린다. 칸의 안쪽 여백만큼 밀어 그림의 옆선을 위의 제목에 맞춘다. */
	.slides { display: grid; gap: 0.5rem; margin-inline: -0.25rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	@container (min-width: 26rem) { .slides { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	.shot { position: relative; display: block; }
	/* 휴대폰을 가로로 든 만큼 낮은 화면에서는 그림의 높이를 묶어, 비율과 폭이 어떻든 칸 하나가 제목까지 보이게 한다. */
	@media (max-height: 30rem) {
		.slides { grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); }
		.shot { max-width: calc(6.25rem * var(--shape)); }
	}
	.cell { display: grid; gap: 0.375rem; width: 100%; padding: 0.25rem; text-align: left; border-radius: var(--radius-md); user-select: none; }
	.cell:hover { background: var(--accent); }
	.cell:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
	.cell[aria-pressed='true'] :global([data-picture]) { outline: 2px solid var(--selected); outline-offset: 1px; }
	.tick {
		position: absolute; top: 0.375rem; right: 0.375rem; display: grid; place-items: center; width: 1.125rem; height: 1.125rem;
		border: 1px solid var(--input); border-radius: calc(var(--radius) * 0.4); background: var(--background); color: var(--selected-foreground);
	}
	.cell[aria-pressed='true'] .tick { border-color: var(--selected); background: var(--selected); }
</style>
