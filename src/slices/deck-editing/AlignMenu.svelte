<!-- 고른 상자를 맞추고 간격을 나누는 메뉴. 하나만 고르면 슬라이드에 맞춘다. 간격은 양 끝 상자를 두고 나누므로 기준과 무관하다. -->
<script lang="ts">
	import {
		AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceBetween, AlignStartHorizontal, AlignStartVertical,
		AlignVerticalSpaceBetween, ChevronDown
	} from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import type { AlignBase, Edge } from './free-layout-align.client.ts';
	import type { Axis } from './free-layout.client.ts';

	let { count, grouped, align, distribute }: {
		/** 지금 옮길 수 있는 상자의 수. 0이면 정렬할 수 없다 */
		count: number; grouped: boolean; align(edge: Edge, base: AlignBase): void; distribute(axis: Axis): void;
	} = $props();
	let chosen = $state<AlignBase>('picks');
	const base = $derived(count > 1 ? chosen : 'slide');
	const touch = '[@media(hover:none)]:min-h-11';
	const edges = [
		[['left', '왼쪽 맞춤', AlignStartVertical], ['center', '가로 가운데 맞춤', AlignCenterVertical], ['right', '오른쪽 맞춤', AlignEndVertical]],
		[['top', '위쪽 맞춤', AlignStartHorizontal], ['middle', '세로 가운데 맞춤', AlignCenterHorizontal], ['bottom', '아래쪽 맞춤', AlignEndHorizontal]]
	] as const;
	const spaces = [['x', '가로 간격 같게', AlignHorizontalSpaceBetween], ['y', '세로 간격 같게', AlignVerticalSpaceBetween]] as const;
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button {...props} variant="ghost" size="icon-sm" class="disabled:pointer-events-auto [@media(hover:none)]:size-11" aria-label="정렬"
				disabled={!count} title={count ? '정렬' : grouped ? '묶음을 풀면 정렬할 수 있습니다' : '상자를 고르면 정렬할 수 있습니다'}>
				<AlignStartVertical aria-hidden="true" /><ChevronDown class="size-2.5 text-muted-foreground" aria-hidden="true" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" class="w-52" collisionPadding={8} aria-label="고른 상자 정렬">
		<DropdownMenu.RadioGroup value={base} onValueChange={(value) => { chosen = value === 'slide' ? 'slide' : 'picks'; }} aria-label="정렬 기준">
			<DropdownMenu.RadioItem class={touch} value="picks" disabled={count < 2}>고른 상자끼리</DropdownMenu.RadioItem>
			<DropdownMenu.RadioItem class={touch} value="slide">슬라이드 기준</DropdownMenu.RadioItem>
		</DropdownMenu.RadioGroup>
		{#each edges as group, at (at)}
			<DropdownMenu.Separator />
			{#each group as [edge, name, Icon] (edge)}
				<DropdownMenu.Item class={touch} onSelect={() => align(edge, base)}><Icon aria-hidden="true" />{name}</DropdownMenu.Item>
			{/each}
		{/each}
		<DropdownMenu.Separator />
		{#each spaces as [axis, name, Icon] (axis)}
			<DropdownMenu.Item class={touch} disabled={count < 3} onSelect={() => distribute(axis)}>
				<Icon aria-hidden="true" />{name}{#if count < 3}<span class="ml-auto text-2xs">3개부터</span>{/if}
			</DropdownMenu.Item>
		{/each}
	</DropdownMenu.Content>
</DropdownMenu.Root>
