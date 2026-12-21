<!-- 묶음의 질문과 답은 내용 파일의 차례와 이름을 그대로 쓴다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { RefSetJson } from './set.wire.ts';

	let { group, active, toggle, copy }: {
		group: Pick<RefSetJson, 'name' | 'about'>; active: boolean; toggle: () => void; copy: () => void;
	} = $props();
	const heading = $props.id();
</script>

<section class="space-y-2 border border-border bg-muted p-3" aria-labelledby={heading}>
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h2 id={heading} class="text-sm font-semibold">{group.name}</h2>
		<div class="flex flex-wrap gap-1">
			<Button variant={active ? 'secondary' : 'outline'} aria-pressed={active}
				onclick={toggle}>{active ? '묶음 보기 중' : '묶음 보기'}</Button>
			<Button variant="ghost" onclick={copy}>묶음 참조 복사</Button>
		</div>
	</div>
	<dl class="grid gap-x-4 gap-y-2 sm:grid-cols-3">
		{#each group.about as [label, value], index (index)}
			<div><dt class="font-medium">{label}</dt><dd class="text-muted-foreground">{value}</dd></div>
		{/each}
	</dl>
</section>
