<!--
	사이드바. 위에 허브 이름, 가운데에 페이지 목록(pages.ts), 아래에 찾기와 밝기 단추를 둔다. 접으면 아이콘 줄이 된다.
	화면이 없는 페이지는 생김새는 같되 눌러도 이동하지 않는다.
	머리의 높이는 머리줄(h-bar)과 같아 두 줄의 아래 선이 한 줄로 이어진다. 지금 페이지는 회색 칠과 굵기로만 보인다.
-->
<script lang="ts">
	import MoonIcon from '@lucide/svelte/icons/moon';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import SearchIcon from '@lucide/svelte/icons/search';
	import SunIcon from '@lucide/svelte/icons/sun';
	import { toggleMode } from 'mode-watcher';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import * as Sidebar from '$hub-ui/ui/sidebar/index.ts';
	import { isCurrentPage, PAGES } from './pages.ts';

	let { onfind }: { onfind: () => void } = $props();

	// 아이콘은 글보다 한 단 흐리고, 지금 페이지에서만 글과 같은 짙기다
	const ITEM = '[&_svg]:text-muted-foreground data-active:[&_svg]:text-sidebar-accent-foreground';
</script>

<Sidebar.Root collapsible="icon">
	<Sidebar.Header class="h-bar justify-center border-b border-sidebar-border py-0">
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton size="sm" tooltipContent="발표 허브" class="group-data-[collapsible=icon]:p-1.5!">
					{#snippet child({ props })}
						<a href={resolve('/(hub)/decks')} {...props}>
							<span class="flex size-5 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground">
								<PresentationIcon class="size-3!" />
							</span>
							<span class="truncate font-semibold">발표 허브</span>
						</a>
					{/snippet}
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Header>

	<Sidebar.Content>
		<Sidebar.Group class="py-2">
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each PAGES as item (item.id)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton size="sm" isActive={isCurrentPage(item, page.url.pathname)} tooltipContent={item.label} class={ITEM}>
								{#snippet child({ props })}
									{#if item.href === null}
										<button type="button" {...props}>
											<item.icon />
											<span>{item.label}</span>
										</button>
									{:else}
										<a href={resolve(item.href)} aria-current={isCurrentPage(item, page.url.pathname) ? 'page' : undefined} {...props}>
											<item.icon />
											<span>{item.label}</span>
										</a>
									{/if}
								{/snippet}
							</Sidebar.MenuButton>
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>

	<Sidebar.Footer class="border-t border-sidebar-border">
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton size="sm" onclick={onfind} tooltipContent="찾기" class={ITEM}>
					<SearchIcon />
					<span class="flex-1 truncate">찾기</span>
					<Kbd class="border bg-background text-3xs group-data-[collapsible=icon]:hidden">⌘K</Kbd>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton size="sm" onclick={toggleMode} tooltipContent="밝기 바꾸기" class={ITEM}>
					<MoonIcon class="dark:hidden" />
					<SunIcon class="hidden dark:block" />
					<span class="truncate dark:hidden">어둡게</span>
					<span class="hidden truncate dark:inline">밝게</span>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Footer>
</Sidebar.Root>
