<!--
	사이드바. 위에 허브 이름, 가운데에 페이지 목록(pages.ts), 아래에 찾기와 밝기 단추를 둔다. 접으면 아이콘 줄이 된다.
	화면이 없는 페이지는 생김새는 같되 눌러도 이동하지 않는다.
	사이드바는 앱 바탕에 놓이고, 지금 페이지만 그 위에 뜬 칩과 색 있는 아이콘으로 드러난다.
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

	// 지금 페이지: 앱 바탕에서 한 단 뜬 면, 색 있는 아이콘
	const CURRENT = 'data-active:bg-card data-active:shadow-xs data-active:hover:bg-card data-active:[&_svg]:text-selected';
</script>

<Sidebar.Root variant="inset" collapsible="icon">
	<Sidebar.Header>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<!-- 허브 표시의 왼쪽 끝을 아래 항목의 아이콘과 같은 선에 둔다 -->
				<Sidebar.MenuButton size="lg" tooltipContent="발표 허브" class="pl-2.5">
					{#snippet child({ props })}
						<a href={resolve('/(hub)/decks')} {...props}>
							<span class="flex aspect-square size-8 items-center justify-center rounded-lg bg-foreground text-background">
								<PresentationIcon class="size-4" />
							</span>
							<span class="truncate text-base font-semibold">발표 허브</span>
						</a>
					{/snippet}
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Header>

	<Sidebar.Content>
		<Sidebar.Group>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each PAGES as item (item.id)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton isActive={isCurrentPage(item, page.url.pathname)} tooltipContent={item.label} class={CURRENT}>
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

	<Sidebar.Footer>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton onclick={onfind} tooltipContent="찾기">
					<SearchIcon />
					<span class="flex-1 truncate">찾기</span>
					<Kbd class="bg-sidebar-accent group-data-[collapsible=icon]:hidden">⌘K</Kbd>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton onclick={toggleMode} tooltipContent="밝기 바꾸기">
					<MoonIcon class="dark:hidden" />
					<SunIcon class="hidden dark:block" />
					<span class="truncate dark:hidden">어둡게</span>
					<span class="hidden truncate dark:inline">밝게</span>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Footer>
</Sidebar.Root>
