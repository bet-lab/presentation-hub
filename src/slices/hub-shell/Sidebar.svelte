<!--
	사이드바. 위에 허브 이름(덱 페이지로 가는 링크), 가운데에 페이지 목록(pages.values.ts), 아래에 찾기, 밝기, 허브 정보 단추를 둔다.
	작업 공간 화면에서는 두 링크가 모두 그 작업 공간의 페이지를 가리킨다.
	접으면 아이콘 줄이 되고, 좁은 화면에서는 시트가 된다. 펼친 동안 오른쪽 가장자리의 손잡이로 너비를 바꾼다.
	머리의 높이는 머리줄(h-bar)과 같아 두 줄의 아래 선이 한 줄로 이어진다. 지금 페이지는 회색 칠과 굵기로만 보인다.
	손가락 화면에서는 단추가 모두 44px 이고 누를 자판이 없는 ⌘K 는 적지 않는다.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import InfoIcon from '@lucide/svelte/icons/info';
	import MoonIcon from '@lucide/svelte/icons/moon';
	import SearchIcon from '@lucide/svelte/icons/search';
	import SunIcon from '@lucide/svelte/icons/sun';
	import { toggleMode } from 'mode-watcher';
	import { asset, resolve } from '$app/paths';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import * as Sheet from '$hub-ui/ui/sheet/index.ts';
	import { SIDEBAR_WIDTH_MOBILE } from '$hub-ui/ui/sidebar/constants.ts';
	import { takeEarlyPress } from './early-press.client.ts';
	import { PAGE_ICONS } from './page-icons.svelte.ts';
	import { DECKS, SLIDES, pagesIn, type HubPage } from './pages.values.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import { OPEN_PALETTE, type ModifierKeyLabel } from './shortcuts.values.ts';
	import type { SidebarWidth } from './sidebar-width.values.ts';
	import WidthHandle from './WidthHandle.svelte';

	let {
		current,
		workspace,
		modifier,
		unread,
		width = $bindable(),
		resizing = $bindable(false),
		release,
		onfind,
		oninfo
	}: {
		/** 지금 페이지. 목록에 없는 주소면 null 이다 */
		current: HubPage | null;
		/** 작업 공간 화면이면 그 작업 공간이다. 링크가 그 작업 공간 안을 가리킨다. 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
		/** 단축키 표의 수정자 글자. 하이드레이션 전에는 null 이다 */
		modifier: ModifierKeyLabel | null;
		/** 아직 보지 않은 답이 온 요청의 수. 「요청」에 보인다 */
		unread: number;
		width: SidebarWidth;
		resizing?: boolean;
		/** 지금 도는 허브의 릴리스 이름. 정식 릴리스가 아니면 null 이다 */
		release: string | null;
		onfind: () => void;
		oninfo: () => void;
	} = $props();

	const sidebar = SidebarPart.useSidebar();
	const active = $derived(current === SLIDES ? DECKS : current);
	const entries = $derived(pagesIn(workspace === null ? 'live' : 'workspace').filter((page) => page !== SLIDES));

	onMount(() => {
		if (takeEarlyPress('find')) onfind();
		if (takeEarlyPress('mode')) toggleMode();
	});

	// 손가락 화면에서는 단추가 44px 이다. 아이콘 줄로 접으면 가로도 44px 이고, 줄의 안쪽 여백까지 넓혀 가운데에 선다
	const TOUCH = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:group-data-[collapsible=icon]:-mx-1.5 '
		+ '[@media(hover:none)]:group-data-[collapsible=icon]:size-11!';
	// 아이콘은 글보다 한 단 흐리고, 지금 페이지에서만 글과 같은 짙기다. 지금 페이지는 굵기 600 이다
	const ITEM = TOUCH + ' [@media(hover:none)]:group-data-[collapsible=icon]:p-3.5! [&_svg]:text-muted-foreground data-active:font-semibold data-active:[&_svg]:text-sidebar-accent-foreground';

	// 툴팁은 아이콘 줄로 접혔을 때만 단다. 부품은 펼친 사이드바와 시트에서 툴팁의 글을 가리기만 하므로, 초점이 돌아온 단추에
	// 보이지 않는 툴팁이 열려 Esc 하나를 먹는다(시트 위의 대화창을 닫은 뒤 Esc 가 시트를 닫지 못한다)
	const tip = <T,>(content: T): T | undefined => (sidebar.state === 'collapsed' && !sidebar.isMobile ? content : undefined);

	// 툴팁을 달고 떼면 부품이 단추를 새로 그려 초점이 사라진다. 접고 펴기 전에 초점이 있던 단추의 이름(data-shell-item)을 적어 두고,
	// 새로 그린 뒤 같은 이름의 단추에 초점을 돌려준다
	let root = $state<HTMLElement | null>(null);
	let focused: string | null = null;
	$effect.pre(() => {
		void sidebar.state;
		const active = document.activeElement;
		focused = active === null ? null : (active.closest('[data-shell-item]')?.getAttribute('data-shell-item') ?? null);
	});
	$effect(() => {
		void sidebar.state;
		if (focused === null || root === null) return;
		const again = root.querySelector<HTMLElement>(`[data-shell-item="${focused}"]`);
		if (again !== null && again !== document.activeElement) again.focus();
	});

	// 좁은 화면의 시트에서 페이지로 가면 시트를 닫는다. 단추 부품에 넘겨 툴팁의 손잡이와 합친다(링크에 바로 달면 펼친 속성이 덮는다)
	const leave = (): void => sidebar.setOpenMobile(false);
</script>

{#if sidebar.isMobile}
	<!-- 받은 사이드바의 시트는 제목과 설명을 바꿀 수 없어 같은 시트에 우리 메뉴를 담는다. -->
	<Sheet.Root bind:open={() => sidebar.openMobile, sidebar.setOpenMobile}>
		<Sheet.Content bind:ref={root} data-sidebar="sidebar" data-slot="sidebar" data-mobile="true"
			side="left" showCloseButton={false} class="w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground"
			style="--sidebar-width: {SIDEBAR_WIDTH_MOBILE};">
			<Sheet.Header class="sr-only">
				<Sheet.Title>사이드바</Sheet.Title>
				<Sheet.Description>페이지 이동, 찾기, 밝기 설정과 허브 정보</Sheet.Description>
			</Sheet.Header>
			<div class="flex h-full w-full flex-col">{@render menu()}</div>
		</Sheet.Content>
	</Sheet.Root>
{:else}
	<SidebarPart.Root collapsible="icon" bind:ref={root}>
		<nav aria-label="허브" class="flex h-full w-full flex-col">{@render menu()}</nav>
	</SidebarPart.Root>
{/if}

{#snippet menu()}
	<SidebarPart.Header class="h-bar justify-center border-b border-sidebar-border py-0">
		<SidebarPart.Menu>
			<SidebarPart.MenuItem>
				<SidebarPart.MenuButton size="sm" data-shell-item="brand" tooltipContent={tip('발표 허브')} class="{TOUCH} group-data-[collapsible=icon]:p-1.5! [@media(hover:none)]:group-data-[collapsible=icon]:p-3!" onclick={leave}>
					{#snippet child({ props })}
						<a href={workspace === null ? resolve(DECKS.route.live.id) : resolve(DECKS.route.workspace.id, { name: workspace.name })} {...props}>
							<!-- 브라우저 탭의 아이콘과 같은 파일이다. 이름은 옆의 글이 말한다 -->
							<img src={asset('favicon.svg')} alt="" class="size-5 shrink-0" />
							<span class="truncate font-semibold">발표 허브</span>
						</a>
					{/snippet}
				</SidebarPart.MenuButton>
			</SidebarPart.MenuItem>
		</SidebarPart.Menu>
	</SidebarPart.Header>

	<SidebarPart.Content>
		<SidebarPart.Group class="py-2">
			<SidebarPart.GroupContent>
				<SidebarPart.Menu>
					{#each entries as item (item.id.name)}
						{@const Icon = PAGE_ICONS[item.id.name]}
						{@const news = item.id.name === 'requests' && unread ? `새 답 ${unread}건` : ''}
						<SidebarPart.MenuItem>
							<SidebarPart.MenuButton
								size="sm"
								data-shell-item={item.id.name}
								isActive={item === active}
								aria-current={item === active ? 'page' : undefined}
								tooltipContent={tip(news ? `${item.label} · ${news}` : item.label)}
								class={ITEM}
								onclick={leave}
							>
								{#snippet child({ props })}
									<a href={workspace === null ? resolve(item.route.live.id) : resolve(item.route.workspace.id, { name: workspace.name })} {...props}>
										<Icon />
										<span>{item.label}</span>
										{#if news}<span class="sr-only">{news}</span>{/if}
									</a>
								{/snippet}
							</SidebarPart.MenuButton>
							{#if news}
								<SidebarPart.MenuBadge aria-hidden="true" data-unread class="rounded-full [@media(hover:none)]:top-3! bg-primary text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">{unread}</SidebarPart.MenuBadge>
								<!-- 아이콘 줄에는 수를 적을 자리가 없다 -->
								<span aria-hidden="true" class="pointer-events-none absolute top-0.5 right-0.5 hidden size-2 rounded-full bg-primary ring-2 ring-sidebar group-data-[collapsible=icon]:block [@media(hover:none)]:top-2"></span>
							{/if}
						</SidebarPart.MenuItem>
					{/each}
				</SidebarPart.Menu>
			</SidebarPart.GroupContent>
		</SidebarPart.Group>
	</SidebarPart.Content>

	<SidebarPart.Footer class="border-t border-sidebar-border">
		<SidebarPart.Menu>
			<SidebarPart.MenuItem>
				<SidebarPart.MenuButton size="sm" data-shell-item="find" data-early="find" onclick={onfind} tooltipContent={tip('찾기')} class={ITEM}>
					<SearchIcon />
					<span class="flex-1 truncate">찾기</span>
					{#if modifier !== null}
						<Kbd class="border bg-background text-3xs group-data-[collapsible=icon]:hidden [@media(hover:none)]:hidden">{OPEN_PALETTE.text(modifier)}</Kbd>
					{/if}
				</SidebarPart.MenuButton>
			</SidebarPart.MenuItem>
			<SidebarPart.MenuItem>
				<!-- 단추의 글은 누르면 될 밝기다. 두 글을 .dark 로 가려 하이드레이션 전에도 맞는 글이 보인다 -->
				<SidebarPart.MenuButton size="sm" data-shell-item="mode" data-early="mode" onclick={toggleMode} tooltipContent={tip(modeLabel)} class={ITEM}>
					<MoonIcon class="dark:hidden" />
					<SunIcon class="hidden dark:block" />
					<span class="truncate dark:hidden">어둡게</span>
					<span class="hidden truncate dark:inline">밝게</span>
				</SidebarPart.MenuButton>
			</SidebarPart.MenuItem>
			<SidebarPart.MenuItem>
				<SidebarPart.MenuButton size="sm" data-shell-item="info" onclick={oninfo} tooltipContent={tip('허브 정보')} class={ITEM}>
					<InfoIcon />
					<span class="flex-1 truncate">허브 정보</span>
					{#if release !== null}
						<span class="text-2xs text-muted-foreground group-data-[collapsible=icon]:hidden">{release}</span>
					{/if}
				</SidebarPart.MenuButton>
			</SidebarPart.MenuItem>
		</SidebarPart.Menu>
	</SidebarPart.Footer>

	<WidthHandle bind:width bind:resizing />
{/snippet}

{#snippet modeLabel()}
	<span class="dark:hidden">어둡게</span>
	<span class="hidden dark:inline">밝게</span>
{/snippet}
