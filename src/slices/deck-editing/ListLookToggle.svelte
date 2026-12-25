<!-- 구간 목록의 그림 크기를 고르는 단추. 고른 것은 이 브라우저에만 남는다 -->
<script lang="ts">
	import GalleryVertical from '@lucide/svelte/icons/gallery-vertical';
	import LayoutList from '@lucide/svelte/icons/layout-list';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import { keepLook, type ListLook } from './list-look.client.ts';

	let { look = $bindable() }: { look: ListLook } = $props();
	const looks = [
		{ value: 'large', label: '큰 그림', Icon: GalleryVertical }, { value: 'small', label: '작은 그림', Icon: LayoutList }
	] as const;

	/** 고른 단추를 다시 누르면 부품이 빈 값을 준다. 늘 하나는 골라져 있다. */
	function resize(value: string) {
		if (value !== 'large' && value !== 'small') return;
		look = value;
		keepLook(value);
	}
</script>

<ToggleGroup.Root type="single" variant="outline" size="sm" class="shrink-0" aria-label="목록의 그림 크기" bind:value={() => look, resize}>
	{#each looks as { value, label, Icon } (value)}
		<ToggleGroup.Item {value} aria-label={label} title={label}
			class="text-muted-foreground data-[state=on]:bg-accent data-[state=on]:text-accent-foreground [@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11"><Icon class="size-3.5" aria-hidden="true" /></ToggleGroup.Item>
	{/each}
</ToggleGroup.Root>
