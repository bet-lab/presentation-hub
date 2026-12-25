<!--
	머리줄의 작업 공간 고르개. 지금 있는 곳(라이브 또는 그 작업 공간)의 이름을 글로 보이는 단추이고, 누르면 작업 공간 메뉴가 열린다.
	메뉴는 열릴 때마다 작업 공간 목록(/workspaces.json)을 받는다. 받는 동안에는 앞서 받은 목록을 그대로 보이고, 받지 못하면 목록 자리에
	그 사실과 다시 하기를 둔다. 겹친 받기는 마지막에 시작한 것의 결과만 쓴다. 앞서 받은 목록이 없으면 불러오는 중이라고 적고, 아래의 실험
	줄은 목록이 정해진 뒤에 둔다. 먼저 두면 목록이 도착하는 순간 아래로 밀려, 누르던 줄이 바뀌거나 누른 것이 사라진다.
	테마·요청 화면에서는 보기 조건을 가지고 옮기며, 그 밖에서 고를 수 있는 줄은 첫 화면 링크다(라이브는 /, 작업 공간은 /w/<이름>). 그냥 누르면 문서를 다시 읽지 않는 이동이고 새 탭으로도 열린다.
	작업 공간 링크는 미리 읽지 않는다. 그 주소의 서버 load 는 작업 공간을 열고(감시를 시작하고, 한도를 넘으면 가장 오래 열지 않은
	것의 감시를 멈춘다), 포인터만 올려도 미리 읽으면 고르지 않은 작업 공간이 열린다.
	열 수 없는 워크트리는 흐리게, 고를 수 없게 두고 둘째 줄에 브랜치 대신 그 까닭을 적는다. 이름과 브랜치는 한 줄에서 말줄임하지만
	까닭은 읽어야 하는 문장이라 자르지 않고, 줄보다 길면 어절 단위로 줄을 바꾼다. 지금 있는 곳의 줄에는 체크 표시와
	aria-current 를 둔다. 목록의 이름은 하나뿐이지 않아(이름이 겹친 둘) 키로 쓰지 않는다.
	고르개의 모습(단추의 글과 폭, 메뉴의 폭, 줄의 꼴과 문구)은 이 파일에서만 정한다.
-->
<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronsUpDownIcon from '@lucide/svelte/icons/chevrons-up-down';
	import Columns2Icon from '@lucide/svelte/icons/columns-2';
	import GitBranchIcon from '@lucide/svelte/icons/git-branch';
	import ArchiveRestoreIcon from '@lucide/svelte/icons/archive-restore';
	import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
	import { tick, untrack } from 'svelte';
	import ExperimentDialog from './ExperimentDialog.svelte';
	import type { ExperimentMode } from './experiment.wire.ts';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ViewQuery } from './view-query.values.ts';
	import { REQUESTS, THEMES } from './pages.values.ts';
	import { currentViewSearch } from './view-state.svelte.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import { loadWorkspaceMenu } from './workspace-menu.client.ts';
	import type { MenuWorkspaceJson } from './workspace-menu.wire.ts';

	let {
		workspace,
		alignEnd
	}: {
		/** 작업 공간 화면이면 그 작업 공간, 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
		alignEnd: boolean;
	} = $props();

	const LIVE = '라이브';
	const requests = $derived(REQUESTS.route.holds(page.route.id));
	const filters = $derived.by(() => {
		const view = ViewQuery.of(currentViewSearch());
		return ViewQuery.of('').with('q', view.get('q')).with('status', view.get('status')).search;
	});
	const comparing = $derived(THEMES.route.holds(page.route.id));
	const query = $derived(currentViewSearch().slice(1));
	const search = $derived(query ? `?${query}` as const : '');
	/** 단추의 글. 지금 있는 곳의 이름이다 */
	const label = $derived(workspace === null ? LIVE : workspace.name);

	// 줄의 체크 자리는 지금 있는 곳이 아니어도 비워 두어 글의 왼쪽 끝을 맞춘다
	const CHECK = 'mt-0.5 self-start';
	// 두 줄짜리 줄: 첫 줄은 이름, 둘째 줄은 작은 흐린 글(브랜치 또는 열 수 없는 까닭)
	const ROW = 'items-start';
	// 목록 자리의 알림 줄(빈 목록, 받지 못함)
	const NOTE = 'px-2 py-1.5 text-xs text-muted-foreground';

	let open = $state(false);
	let mode = $state<ExperimentMode | null>(null);
	let trigger = $state<HTMLButtonElement | null>(null);

	async function closeExperiment() {
		mode = null;
		// 실험을 만들거나 버렸을 수 있다. 다음에 열 때 옛 목록 아래의 줄이 밀리지 않게 새로 받는다
		workspaces = null;
		await tick();
		trigger?.focus();
	}

	let workspaces = $state<readonly MenuWorkspaceJson[] | null>(null);
	let failed = $state(false);

	// 몇 번째로 시작한 받기인지 센다. 받기가 겹치면 마지막에 시작한 것의 결과만 쓴다
	let started = 0;

	// fetch 는 창에 묶인 함수라 그대로 넘겨 다른 this 로 부르면 던진다. 감싸서 넘긴다
	const load = async (): Promise<void> => {
		started += 1;
		const mine = started;
		const got = await loadWorkspaceMenu({ url: resolve('/workspaces.json'), fetch: (input) => fetch(input) });
		if (mine !== started) return;
		if (got === null) {
			failed = true;
		} else {
			workspaces = got;
			failed = false;
		}
	};

	$effect(() => {
		if (open) untrack(() => void load());
	});

	const current = (item: MenuWorkspaceJson): boolean => item.openable && workspace !== null && item.name === workspace.name;
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button
				{...props}
				bind:ref={trigger}
				variant="outline"
				size="sm"
				class="max-w-48 min-w-0 {alignEnd ? 'ml-auto' : ''}"
				title={label}
				aria-label={`${label}, 작업 공간 고르기`}
				data-testid="workspace-menu"
			>
				<span class="min-w-0 truncate" data-testid={workspace === null ? undefined : 'workspace-name'}>{label}</span>
				<ChevronsUpDownIcon data-icon="inline-end" class="text-muted-foreground" aria-hidden="true" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<!-- 허브의 머리줄 안에서 열어 메뉴도 본문 랜드마크에 둔다. -->
	<DropdownMenu.Content align="end" class="w-64" portalProps={{ disabled: true }}
		onCloseAutoFocus={(event) => { if (mode) event.preventDefault(); }}>
		<DropdownMenu.Group>
			<DropdownMenu.GroupHeading>작업 공간</DropdownMenu.GroupHeading>
			<DropdownMenu.Item>
				{#snippet child({ props })}
					<a {...props} href={requests ? resolve(`/(hub)/(live)/requests${filters}`) : comparing ? resolve(`/(hub)/(live)/themes${search}`) : resolve('/')} aria-current={workspace === null ? 'true' : undefined} data-testid="workspace-menu-live">
						<CheckIcon class={workspace === null ? '' : 'invisible'} aria-hidden="true" data-testid="workspace-menu-check" />
						<span class="min-w-0 truncate">{LIVE}</span>
					</a>
				{/snippet}
			</DropdownMenu.Item>
			<DropdownMenu.Separator />
			{#if failed}
				<div class={NOTE}>작업 공간 목록을 읽지 못했습니다.</div>
				<DropdownMenu.Item
					onSelect={(event) => {
						// 메뉴를 닫지 않고 다시 받는다
						event.preventDefault();
						void load();
					}}>다시 하기</DropdownMenu.Item
				>
			{:else if workspaces === null}
				<div class={NOTE}>작업 공간 목록을 불러오는 중입니다.</div>
			{:else if workspaces.length === 0}
				<div class={NOTE}>다른 워크트리가 없습니다.</div>
			{:else}
				{#each workspaces as item, i (i)}
					{#if item.openable}
						<DropdownMenu.Item class={ROW}>
							{#snippet child({ props })}
								<a
									{...props}
									href={requests ? resolve(`/(hub)/w/[name]/requests${filters}`, { name: item.name }) : comparing ? resolve(`/(hub)/w/[name]/themes${search}`, { name: item.name }) : resolve('/w/[name]', { name: item.name })}
									data-sveltekit-preload-data="false"
									aria-current={current(item) ? 'true' : undefined}
									data-testid="workspace-menu-item"
									data-workspace-name={item.name}
								>
									<CheckIcon class="{CHECK} {current(item) ? '' : 'invisible'}" aria-hidden="true" data-testid="workspace-menu-check" />
									<span class="flex min-w-0 flex-col">
										<span class="truncate" title={item.name} data-testid="workspace-menu-name">{item.name}</span>
										<span class="truncate text-2xs text-muted-foreground" data-testid="workspace-menu-detail">{item.branch ?? '브랜치 없음'}</span>
									</span>
								</a>
							{/snippet}
						</DropdownMenu.Item>
					{:else}
						<DropdownMenu.Item disabled class={ROW} data-testid="workspace-menu-item" data-workspace-name={item.name}>
							<CheckIcon class="{CHECK} invisible" aria-hidden="true" />
							<span class="flex min-w-0 flex-col">
								<span class="truncate" title={item.name} data-testid="workspace-menu-name">{item.name}</span>
								<span class="text-2xs text-balance break-keep text-muted-foreground" data-testid="workspace-menu-detail">{item.blocked}</span>
							</span>
						</DropdownMenu.Item>
					{/if}
				{/each}
			{/if}
		</DropdownMenu.Group>
		{#if workspaces !== null || failed}
			<DropdownMenu.Separator />
			<DropdownMenu.Group>
				<DropdownMenu.GroupHeading>실험</DropdownMenu.GroupHeading>
				{#if workspace}
					<DropdownMenu.Item class="min-h-9">
						{#snippet child({ props })}
							<a {...props} href={resolve('/(hub)/w/[name]/changes', { name: workspace.name })} data-sveltekit-preload-data="false" data-testid="workspace-menu-changes">
								<Columns2Icon aria-hidden="true" />바뀐 구간 보기
							</a>
						{/snippet}
					</DropdownMenu.Item>
				{/if}
				{#if workspace || workspaces?.some((item) => item.openable)}
					<DropdownMenu.Item class="min-h-9" onSelect={() => (mode = 'manage')}>
						<SlidersHorizontalIcon aria-hidden="true" />실험 관리
					</DropdownMenu.Item>
				{/if}
				<DropdownMenu.Item class="min-h-9" onSelect={() => (mode = 'create')}>
					<GitBranchIcon aria-hidden="true" />새 실험
				</DropdownMenu.Item>
				<DropdownMenu.Item class="min-h-9" onSelect={() => (mode = 'restore')}>
					<ArchiveRestoreIcon aria-hidden="true" />버린 실험 복원
				</DropdownMenu.Item>
			</DropdownMenu.Group>
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>

{#if mode}
	{#key workspace?.name}
		<ExperimentDialog
			{mode}
			current={workspace?.name ?? null}
			available={(workspaces ?? []).filter((item) => item.openable).map((item) => item.name)}
			onclose={closeExperiment}
		/>
	{/key}
{/if}
