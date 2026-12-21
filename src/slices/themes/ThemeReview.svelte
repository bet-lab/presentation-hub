<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ThumbsUp from '@lucide/svelte/icons/thumbs-up';
	import ThumbsDown from '@lucide/svelte/icons/thumbs-down';
	import Lock from '@lucide/svelte/icons/lock-keyhole';
	import type { ThemeMeta } from './theme.wire.ts';
	import type { ThemeReasons } from './theme.values.ts';
	import { untrack } from 'svelte';

	let { theme, reasons }: { theme: ThemeMeta; reasons: ThemeReasons } = $props();
	// 공개 예제에서 시험한 값은 테마별로 이 화면에만 둔다.
	let like = $state(untrack(() => theme.marks?.like ?? null));
	let chosen = $state<string[]>(untrack(() => theme.marks?.reasons ?? []));
	let note = $state(untrack(() => theme.marks?.note ?? ''));
	let status = $state(untrack(() => theme.status));
	const choices = $derived(like === false ? reasons.dislike : reasons.like);
	function judge(next: boolean) {
		like = like === next ? null : next;
		chosen = [];
	}
</script>

<section aria-label={theme.name + ' 판정과 상태'} data-review={theme.id} class="review min-w-0 border border-border bg-muted p-3">
	<div class="review-fields">
		<div class="space-y-2">
			<h2 class="text-sm font-semibold">{theme.name} 판정</h2>
			<div class="flex flex-wrap gap-1">
				<Button variant={like === true ? 'default' : 'outline'} aria-pressed={like === true} onclick={() => judge(true)}><ThumbsUp />좋아요</Button>
				<Button variant={like === false ? 'default' : 'outline'} aria-pressed={like === false} onclick={() => judge(false)}><ThumbsDown />싫어요</Button>
			</div>
		</div>
		<fieldset class="min-w-0 space-y-2">
			<legend class="font-medium">까닭</legend>
			<div class="flex flex-wrap gap-1">
				{#if like === null}
					<p class="py-1 text-muted-foreground">판정 후 고를 수 있습니다.</p>
				{:else}
					{#each choices as word (word)}
						<Button variant={chosen.includes(word) ? 'default' : 'outline'} aria-pressed={chosen.includes(word)}
							onclick={() => chosen = chosen.includes(word) ? chosen.filter((s) => s !== word) : [...chosen, word]}>{word}</Button>
					{/each}
				{/if}
			</div>
		</fieldset>
		<label class="grid min-w-0 gap-2 font-medium">상태
			<select class="h-control rounded-md border border-input bg-background px-2 font-normal" bind:value={status}>
				<option value="candidate">후보</option>
				<option value="adopted">채택</option>
				<option value="retired">은퇴</option>
			</select>
		</label>
		<label class="note grid min-w-0 gap-2 font-medium">메모
			<textarea rows="2" bind:value={note} class="w-full resize-y rounded-md border border-input bg-background px-2 py-1 font-normal leading-5"></textarea>
		</label>
		<div class="save flex flex-col gap-2">
			<span class="flex items-center gap-1 text-2xs text-muted-foreground"><Lock class="size-3" />읽기 전용</span>
			<Button disabled>저장</Button>
		</div>
	</div>
</section>

<style>
	.review { container-type: inline-size; }
	.review-fields {
		display: grid;
		grid-template-columns: auto minmax(13rem, 1fr) 6rem minmax(12rem, 2fr) auto;
		align-items: start;
		gap: 1.25rem;
	}
	@container (max-width: 51rem) {
		.review-fields { grid-template-columns: 1fr auto; gap: 0.75rem; }
		fieldset, .note, .save { grid-column: 1 / -1; }
		label:not(.note) { grid-row: 1; grid-column: 2; }
		.save { flex-direction: row; align-items: center; justify-content: space-between; }
		textarea { min-height: 5.625rem; }
	}
	@container (max-width: 17rem) {
		.review-fields { grid-template-columns: 1fr; }
		label:not(.note) { grid-area: auto; }
	}
</style>
