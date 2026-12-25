<!-- 바뀐 값. 두 단은 위의 두 그림과 같은 자리에 서고, 달라진 낱말만 바탕을 칠한다 -->
<script lang="ts">
	import { wordMarks, type ChangedValue } from './changed-values.wire.ts';

	let { values }: { values: readonly ChangedValue[] } = $props();
	const id = $props.id();
</script>

{#snippet side(value: string | null, [before, changed, after]: readonly string[], tone: 'old' | 'new')}
	<p class="wrap-anywhere whitespace-pre-line" data-value={tone}>
		{#if value === null}<span class="text-muted-foreground">없음</span>{:else}{before}{#if changed}<mark class={tone}>{changed}</mark>{/if}{after}{/if}
	</p>
{/snippet}

<section aria-labelledby={id}>
	<h3 {id} class="text-xs font-semibold">바뀐 값</h3>
	<div class="mt-1.5 border-y text-xs" data-values>
		{#each values as value, index (index)}
			{@const marks = wordMarks(value.before, value.after)}
			<div class="value">
				<p class="text-2xs text-muted-foreground">{value.label}</p>
				{@render side(value.before, marks.before, 'old')}
				{@render side(value.after, marks.after, 'new')}
			</div>
		{/each}
	</div>
</section>

<style>
	.value { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.125rem 1rem; padding-block: 0.5rem; }
	.value > :first-child { grid-column: 1 / -1; }
	.value + .value { border-top: 1px solid var(--border); }
	mark { border-radius: 2px; color: inherit; }
	mark.old { background: var(--accent); }
	mark.new { background: color-mix(in oklch, var(--selected) 18%, transparent); }
</style>
