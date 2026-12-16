<!--
	사이드바. 위에 허브 이름, 가운데에 페이지 목록(pages.ts), 아래에 찾기와 밝기 단추를 둔다. 접으면 아이콘 줄이 된다.
	화면이 없는 페이지는 생김새는 같되 눌러도 이동하지 않는다.
	사이드바는 밝게에서도 숯색 면이다. 지금 페이지는 한 단 밝은 숯색 면에 강조색 세로선을 세우고, 가리킨 줄도 한 단 밝은 숯색이다.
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

	// 항목은 사이드바의 폭을 다 쓴다. 접으면 아이콘 줄의 가운데에 네모로 선다
	const BLEED = 'px-0 group-data-[collapsible=icon]:px-2';
	// 사이드바 항목의 글은 본문 크기다
	const ITEM = 'px-4 text-sm';
	// 지금 페이지. 줄의 왼쪽 끝에 강조색 곧은 선을 세우고 면은 한 단 밝은 숯색으로 둔다.
	// 줄 전체를 강조색으로 칠하지 않는 까닭: 편집기에서 고른 구간의 칠과 같은 무게로 겹쳐, 고른 것이 둘로 읽힌다
	const CURRENT =
		'relative data-active:bg-sidebar-accent data-active:font-semibold data-active:text-sidebar-accent-foreground data-active:before:absolute data-active:before:inset-y-0 data-active:before:left-0 data-active:before:w-0.75 data-active:before:bg-sidebar-primary';
</script>

<Sidebar.Root collapsible="icon" class="border-sidebar-border">
	<Sidebar.Header class="{BLEED} h-bar shrink-0 justify-center border-b border-sidebar-accent py-0">
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton tooltipContent="발표 허브" class="{ITEM} text-sidebar-accent-foreground">
					{#snippet child({ props })}
						<a href={resolve('/(hub)/decks')} {...props}>
							<span class="-mx-0.5 flex size-5 shrink-0 items-center justify-center bg-sidebar-foreground text-sidebar">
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
		<Sidebar.Group class={BLEED}>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each PAGES as item (item.id)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton isActive={isCurrentPage(item, page.url.pathname)} tooltipContent={item.label} class="{ITEM} {CURRENT}">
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

	<Sidebar.Footer class="{BLEED} border-t border-sidebar-accent">
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton onclick={onfind} tooltipContent="찾기" class={ITEM}>
					<SearchIcon />
					<span class="flex-1 truncate">찾기</span>
					<Kbd class="bg-sidebar-accent font-mono text-2xs text-sidebar-foreground group-data-[collapsible=icon]:hidden">⌘K</Kbd>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton onclick={toggleMode} tooltipContent="밝기 바꾸기" class={ITEM}>
					<MoonIcon class="dark:hidden" />
					<SunIcon class="hidden dark:block" />
					<span class="truncate dark:hidden">어둡게</span>
					<span class="hidden truncate dark:inline">밝게</span>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Footer>
</Sidebar.Root>
