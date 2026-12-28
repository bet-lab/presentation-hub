<script lang="ts">
	/** 이름표는 가장자리에서 안쪽으로 옮기되, 연결선은 막대의 눈금에 맞춘다. */
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import Timer from '@lucide/svelte/icons/timer';
	import { percent, type beatRows } from './timeline-controls.client.ts';

	let { mark, dragging, chosen, auto, editable, ...rest }: HTMLButtonAttributes & {
		mark: ReturnType<typeof beatRows>['marks'][number];
		dragging: boolean;
		chosen: boolean;
		editable: boolean;
		auto?: number;
	} = $props();
	const hint = $derived(editable ? (chosen ? '눌러서 설정 · 끌어서 이동' : '눌러서 선택 · 끌어서 이동') : '눌러서 선택');
</script>

<button {...rest} type="button" class={['beat', { dragging }]} style:left={mark.position + '%'} style:--offset={mark.offset + 'px'}
	style:bottom={mark.row * 46 + 'px'} style:--stem={mark.row * 46 + 'px'}
	aria-label={percent(mark.at) + ' 멈춤 지점'} aria-keyshortcuts="ArrowLeft ArrowRight Delete Space Enter Escape"
	title={(auto === undefined ? '발표 시 클릭으로 넘김' : '발표 시 ' + auto + 'ms 후 자동 넘김') + ' · ' + hint}
	aria-haspopup={chosen && editable ? 'dialog' : undefined} aria-pressed={chosen} data-beat={mark.index + 1} data-at={mark.at}>
	<span class="tag text-2xs tabular-nums">
		{#if chosen && editable}<Settings2 class="size-3.5" aria-hidden="true" />
		{:else if auto !== undefined}<Timer class="size-3.5 text-selected" aria-hidden="true" />{/if}
		{percent(mark.at)}
	</span>
</button>

<style>
	.beat {
		position: absolute;
		width: 76px;
		height: 44px;
		display: grid;
		justify-items: center;
		align-content: start;
		padding-top: 2px;
		pointer-events: auto;
		transform: translateX(calc(-50% + var(--offset)));
		touch-action: none;
		user-select: none;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 24px;
		min-width: 44px;
		gap: 3px;
		padding-inline: 5px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--background);
	}
	.beat::after {
		content: '';
		position: absolute;
		top: 26px;
		left: calc(50% - var(--offset));
		height: calc(18px + var(--stem));
		border-left: 1px solid var(--border);
		pointer-events: none;
	}
	.beat:hover .tag { border-color: var(--selected); color: var(--selected); }
	.beat:focus-visible { outline: none; }
	.beat:focus-visible .tag { outline: 2px solid var(--ring); outline-offset: 2px; }
	.beat[aria-pressed="true"] .tag, .beat.dragging .tag { border-color: var(--selected); background: var(--selected); color: var(--background); }
	.beat[aria-pressed="true"]::after, .beat.dragging::after { border-color: var(--selected); }
</style>
