<!-- 묶음의 질문과 답은 내용 파일의 차례와 이름을 그대로 쓴다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import type { RefSetJson } from './set.wire.ts';

	let { group, active, toggle, copy, children }: {
		group: Pick<RefSetJson, 'name' | 'about'>; active: boolean; toggle: () => void; copy: () => void;
		/** 단추 끝에 두는 메뉴. */
		children?: Snippet;
	} = $props();
	const heading = $props.id();
</script>

<section class="space-y-2 border border-border bg-muted p-3" aria-labelledby={heading}>
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h2 id={heading} class="text-sm font-semibold">{group.name}</h2>
		<div class="flex flex-wrap gap-1">
			<ToggleButton pressed={active} onclick={toggle}>묶음 보기</ToggleButton>
			<Button variant="ghost" class="[@media(hover:none)]:min-h-11" onclick={copy}>묶음 참조 복사</Button>
			{@render children?.()}
		</div>
	</div>
	{#if group.about.length}
		<dl class="grid gap-x-4 gap-y-2 sm:grid-cols-3">
			{#each group.about as [label, value], index (index)}
				<div><dt class="font-medium">{label}</dt><dd class="text-muted-foreground">{value}</dd></div>
			{/each}
		</dl>
	{/if}
</section>
