<!-- 작업 공간 메뉴. 지금 보는 작업 공간을 보이고, 라이브와 작업 공간 가운데 하나를 고른다 -->
<script lang="ts">
	import ChevronsUpDownIcon from '@lucide/svelte/icons/chevrons-up-down';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';

	const LIVE = 'live';
	const WORKSPACES = ['deck-refresh', 'theme-trial'];

	let current = $state(LIVE);
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button variant="outline" size="sm" aria-label="작업 공간" class="border-input" {...props}>
				{#if current === LIVE}
					<span>라이브</span>
				{:else}
					<span class="font-mono text-xs">{current}</span>
				{/if}
				<ChevronsUpDownIcon class="text-muted-foreground" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" class="min-w-44">
		<DropdownMenu.Group>
			<DropdownMenu.GroupHeading>작업 공간</DropdownMenu.GroupHeading>
			<DropdownMenu.RadioGroup bind:value={current}>
				<DropdownMenu.RadioItem value={LIVE} class="text-sm">라이브</DropdownMenu.RadioItem>
				{#each WORKSPACES as name (name)}
					<DropdownMenu.RadioItem value={name}><span class="font-mono text-xs">{name}</span></DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Group>
	</DropdownMenu.Content>
</DropdownMenu.Root>
