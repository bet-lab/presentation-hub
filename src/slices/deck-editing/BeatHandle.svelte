<script lang="ts">
	/** 멈춤점 하나의 손잡이. 44px 안에 점과 %를 함께 둔다. 옮기고 지우는 일은 시간축이 맡는다. */
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { percent, type beatRows } from './timeline-controls.client.ts';

	let { mark, dragging, chosen, ...rest }: HTMLButtonAttributes & {
		mark: ReturnType<typeof beatRows>['marks'][number];
		dragging: boolean;
		chosen: boolean;
	} = $props();
</script>

<button {...rest} type="button" class="beat" class:dragging style:left={mark.position + '%'} style:top={mark.row * 46 + 'px'}
	aria-label={percent(mark.at) + ' 멈춤 지점'} aria-keyshortcuts="ArrowLeft ArrowRight Delete Space Enter Escape"
	aria-pressed={chosen} data-beat={mark.index + 1} data-at={mark.at}>
	<span class="dot"></span><span class="text-2xs tabular-nums">{percent(mark.at)}</span>
</button>

<style>
	.beat {
		position: absolute;
		width: 44px;
		height: 44px;
		display: grid;
		justify-items: center;
		align-content: center;
		transform: translateX(-50%);
		touch-action: none;
		user-select: none;
		border-radius: var(--radius);
	}
	.beat:hover, .beat.dragging { background: var(--accent); }
	.beat:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	.dot { width: 0.5rem; height: 0.5rem; border: 1px solid var(--muted-foreground); border-radius: 50%; }
	.beat[aria-pressed="true"] .dot, .beat.dragging .dot { background: var(--selected); border-color: var(--selected); }
</style>
