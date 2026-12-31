<!-- 테마 이름·묶음·ID로 찾는다. 결과를 고르기 전까지 현재 비교 대상과 미리보기는 바뀌지 않는다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let {
		value = $bindable(''),
		input = $bindable<HTMLInputElement | null>(null),
		matches,
		active,
		fullWidth = false,
		below,
		beside,
		onSelect,
		onEscapeEmpty
	}: {
		value?: string;
		input?: HTMLInputElement | null;
		matches: readonly ThemeMeta[];
		active: boolean;
		fullWidth?: boolean;
		/** 검색 칸 바로 아래에 두는 거르개 */
		below?: Snippet;
		beside?: Snippet;
		onSelect: (id: string) => void;
		onEscapeEmpty?: () => void;
	} = $props();
</script>

<div class={below ? 'flex w-93 flex-wrap gap-2 max-sm:w-full' : 'contents'}>
	<SearchField bind:ref={input} label="테마 검색" placeholder="테마 이름, 묶음, ID 검색" bind:value
		class={fullWidth ? 'max-w-none flex-1' : below ? 'w-auto max-w-none flex-1 sm:basis-full' : undefined}
		onkeydown={(event) => {
			if (event.isComposing || event.keyCode === 229) return;
			if (event.key === 'Enter' && matches[0]) {
				event.preventDefault();
				onSelect(matches[0].id);
			}
			if (event.key === 'Escape') {
				if (value) {
					event.stopPropagation();
					value = '';
				} else if (onEscapeEmpty) {
					event.stopPropagation();
					onEscapeEmpty();
				}
			}
		}} />
	{@render below?.()}
</div>
{@render beside?.()}
{#if active}
	<div class="flex max-h-[min(11rem,40svh)] w-full flex-wrap items-center gap-2 overflow-auto rounded-md border border-border bg-muted px-3 py-2"
		role="group" aria-label="테마 검색 결과">
		<span role="status" class="text-xs font-medium">{matches.length ? matches.length + '개' : '검색에 맞는 테마가 없습니다.'}</span>
		{#each matches as match (match.id)}
			<Button variant="outline" title={match.id} class="max-w-full [@media(hover:none)]:min-h-11"
				onclick={() => onSelect(match.id)}>
				<span class="truncate">{match.name}</span>
			</Button>
		{/each}
		<Button variant="ghost" class="[@media(hover:none)]:min-h-11" onclick={() => { value = ''; }}>검색 지우기</Button>
		<span class="text-2xs text-muted-foreground">결과를 고르기 전까지 비교 대상은 바뀌지 않습니다.</span>
	</div>
{/if}
