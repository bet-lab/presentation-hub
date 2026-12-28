<script lang="ts">
	/** 멈춤점 하나의 손잡이. 44px 안에 %와 점을 함께 두고, 점은 막대의 눈금 끝에 선다. 옮기고 지우는 일은 시간축이 맡는다. */
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Timer from '@lucide/svelte/icons/timer';
	import { percent, type beatRows } from './timeline-controls.client.ts';

	let { mark, dragging, chosen, auto, ...rest }: HTMLButtonAttributes & {
		mark: ReturnType<typeof beatRows>['marks'][number];
		dragging: boolean;
		chosen: boolean;
		auto?: number;
	} = $props();
</script>

<button {...rest} type="button" class={['beat', { dragging }]} style:left={mark.position + '%'} style:bottom={mark.row * 46 + 'px'} style:--stem={mark.row * 46 + 'px'}
	aria-label={percent(mark.at) + ' 멈춤 지점'} aria-keyshortcuts="ArrowLeft ArrowRight Delete Space Enter Escape"
	title={auto === undefined ? '클릭으로 넘김' : auto + 'ms 후 자동 넘김'}
	aria-pressed={chosen} data-beat={mark.index + 1} data-at={mark.at}>
	<span class="text-2xs tabular-nums">{percent(mark.at)}</span><span class="dot">
		{#if auto !== undefined}<Timer class="absolute -top-1 -left-1 size-3.5 rounded-full bg-background text-selected" aria-hidden="true" />{/if}
	</span>
</button>

<style>
	.beat {
		position: absolute;
		width: 44px;
		height: 44px;
		display: grid;
		justify-items: center;
		align-content: end;
		row-gap: 0.125rem;
		pointer-events: auto;
		transform: translateX(-50%);
		touch-action: none;
		user-select: none;
		border-radius: var(--radius);
	}
	.beat:hover, .beat.dragging { background: var(--accent); }
	.beat:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	.dot { position: relative; width: 0.625rem; height: 0.625rem; border: 2px solid var(--muted-foreground); border-radius: 50%; background: var(--background); }
	/* 겹쳐서 윗줄에 선 점은 눈금까지 줄을 내린다 */
	.dot::after { content: ''; position: absolute; top: calc(100% + 2px); left: calc(50% - 1px); width: 2px; height: var(--stem); background: var(--muted-foreground); }
	.beat[aria-pressed="true"] .dot, .beat.dragging .dot { background: var(--selected); border-color: var(--selected); }
</style>
