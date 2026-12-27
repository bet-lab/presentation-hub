<!-- 고르기 화면의 단계 단추와 이어서 보기. 나란히 놓은 버전이 모두 함께 움직인다. -->
<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import type { TakePlayback } from './take-playback.svelte.ts';

	let { play, together, openFull }: {
		play: TakePlayback;
		/** 함께 바뀌는 슬라이드를 적은 글 */
		together: string;
		/** 화면 가득 본다. 주지 않으면 그 단추를 두지 않는다 */
		openFull?(): void;
	} = $props();
	const touch = '[@media(hover:none)]:min-h-11';
	const icon = '[@media(hover:none)]:size-11';
</script>

<div class="steps flex flex-wrap items-center gap-2 border-t bg-background px-3 py-2">
	<Button variant="secondary" class={touch} title="현재 슬라이드의 버전을 단계별로 재생합니다" onclick={play.play}>
		{#if play.playing}<Pause aria-hidden="true" />일시정지{:else}<Play aria-hidden="true" />버전 재생{/if}
	</Button>
	{#if play.last || play.big}
		<!-- design-lint: arrow-only — 글 없는 앞·다음 단추다 -->
		<Button size="icon" variant="ghost" class={icon} aria-label="이전 화면" title="이전 화면" disabled={!play.canBack} onclick={() => play.move(-1)}><ChevronLeft aria-hidden="true" /></Button>
		<div class="flex flex-wrap items-center gap-1" role="group" aria-label="화면">
			{#each { length: play.last + 1 }, at (at)}
				<button type="button" class="step rounded-md border px-2 tabular-nums" aria-pressed={play.step === at} onclick={() => play.seek(at)}>{at + 1}</button>
			{/each}
		</div>
		<!-- design-lint: arrow-only — 글 없는 앞·다음 단추다 -->
		<Button size="icon" variant="ghost" class={icon} aria-label="다음 화면" title="다음 화면" disabled={!play.canNext} onclick={() => play.move(1)}><ChevronRight aria-hidden="true" /></Button>
	{/if}
	{#if openFull}
		<Button variant="ghost" class={touch} title="전체화면으로 버전 비교 (Esc로 종료)" onclick={openFull}><Maximize aria-hidden="true" />전체화면 <Kbd class="keys">F</Kbd></Button>
	{/if}
	<span class="text-2xs text-muted-foreground" aria-live="polite">{play.step < 0 ? '앞 슬라이드' : play.step > play.last ? '뒤 슬라이드' : ''}</span>
	{#if together}<span class="ml-auto text-2xs text-muted-foreground" data-take-partners>{together}</span>{/if}
</div>

<style>
	.step { height: var(--spacing-control); min-width: 1.75rem; }
	.step[aria-pressed='true'] { background: var(--selected); border-color: var(--selected); color: var(--selected-foreground); }
	.step:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
	@media (hover: none) {
		.step { min-height: 2.75rem; min-width: 2.75rem; }
		.steps :global(.keys) { display: none; }
	}
	@media (max-width: 46rem) { .steps { position: sticky; bottom: 0; } }
</style>
