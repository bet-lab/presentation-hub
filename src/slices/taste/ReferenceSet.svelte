<!-- 묶음마다 이름과 장수만 한 줄로 세우고, 고른 묶음의 설명만 그 아래에 편다. 질문과 답은 내용 파일의 차례와 이름을 그대로 쓴다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import type { RefSetJson } from './set.wire.ts';

	type Group = Pick<RefSetJson, 'id' | 'name' | 'about' | 'members'>;
	let { groups, group, toggle, copy, children }: {
		groups: readonly Group[]; group: Group | undefined; toggle: (id: string) => void; copy: (id: string) => void;
		/** 고른 묶음의 단추 끝에 두는 메뉴. */
		children?: Snippet;
	} = $props();
	const label = $props.id();
</script>

<div class="flex flex-wrap items-center gap-1" role="group" aria-labelledby={label}>
	<span id={label} class="mr-1 text-muted-foreground">묶음</span>
	{#each groups as { id, name, members } (id)}
		<ToggleButton pressed={group?.id === id} class="max-w-full" onclick={() => toggle(id)}>
			<span class="truncate">{name}</span> <span class="text-muted-foreground tabular-nums">{members.length}</span>
		</ToggleButton>
	{/each}
</div>
{#if group}
	<section class="flex flex-wrap items-start justify-end gap-2 border border-border bg-muted p-3" aria-label={group.name}>
		{#if group.about.length}
			<dl class="grid min-w-0 flex-1 basis-80 gap-x-4 gap-y-2 sm:grid-cols-3">
				{#each group.about as [name, value], index (index)}
					<div><dt class="font-medium">{name}</dt><dd class="text-muted-foreground">{value}</dd></div>
				{/each}
			</dl>
		{/if}
		<div class="flex flex-wrap gap-1">
			<Button variant="ghost" class="[@media(hover:none)]:min-h-11" onclick={() => copy(group.id)}>에이전트용 주소 복사</Button>
			{@render children?.()}
		</div>
	</section>
{/if}
