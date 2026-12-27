<!--
	머리줄의 작업 공간 고르개. 지금 있는 곳을 글로 보이는 단추이고(라이브는 「라이브」, 실험은 「실험 · 이름」), 누르면 메뉴가 열린다.
	실험의 단추는 줄지 않는다. 자리가 모자라면 머리줄의 제목이 먼저 준다.
	화면의 글에서는 작업 공간과 워크트리를 모두 「실험」이라고 부른다.
	메뉴는 열릴 때마다 작업 공간 목록(/workspaces.json)을 받는다. 받는 동안에는 앞서 받은 목록을 그대로 보이고, 받지 못하면 목록 자리에
	그 사실과 다시 불러오기를 둔다. 겹친 받기는 마지막에 시작한 것의 결과만 쓴다. 앞서 받은 목록이 없으면 불러오는 중이라고 적고, 아래의 실험
	줄은 목록이 정해진 뒤에 둔다. 먼저 두면 목록이 도착하는 순간 아래로 밀려, 누르던 줄이 바뀌거나 누른 것이 사라진다.
	고를 수 있는 줄은 보던 페이지와 보기 조건을 지킨 건너편의 주소다(counterpart.svelte.ts). 편집하던 덱이 건너편에 있으면 그 편집기로 간다. 그냥 누르면 문서를 다시 읽지 않는 이동이고 새 탭으로도 열린다.
	작업 공간 링크는 미리 읽지 않는다. 그 주소의 서버 load 는 작업 공간을 열고(감시를 시작하고, 한도를 넘으면 가장 오래 열지 않은
	것의 감시를 멈춘다), 포인터만 올려도 미리 읽으면 고르지 않은 작업 공간이 열린다.
	열 수 없는 워크트리는 흐리게, 고를 수 없게 두고 둘째 줄에 브랜치 대신 그 까닭을 적는다. 이름과 브랜치는 한 줄에서 말줄임하지만
	까닭은 읽어야 하는 문장이라 자르지 않고, 줄보다 길면 어절 단위로 줄을 바꾼다. 지금 있는 곳의 줄에는 체크 표시와
	aria-current 를 둔다. 목록의 이름은 하나뿐이지 않아(이름이 겹친 둘) 키로 쓰지 않는다.
	고르개의 모습(단추의 글과 폭, 메뉴의 폭, 줄의 꼴과 문구)은 이 파일에서만 정한다.
-->
<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import ChevronsUpDownIcon from '@lucide/svelte/icons/chevrons-up-down';
	import Columns2Icon from '@lucide/svelte/icons/columns-2';
	import GitBranchIcon from '@lucide/svelte/icons/git-branch';
	import ArchiveRestoreIcon from '@lucide/svelte/icons/archive-restore';
	import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
	import { onMount, tick, untrack } from 'svelte';
	import { takeEarlyPress } from './early-press.client.ts';
	import ExperimentDialog from './ExperimentDialog.svelte';
	import type { ExperimentMode } from './experiment.wire.ts';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { displayName, loadLabel } from './experiment-names.svelte.ts';
	import { counterpart } from './counterpart.svelte.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import { loadWorkspaceMenu } from './workspace-menu.client.ts';
	import type { MenuWorkspaceJson } from './workspace-menu.wire.ts';

	let {
		workspace,
		alignEnd,
		mode = $bindable(null),
		chosen = $bindable(null)
	}: {
		/** 작업 공간 화면이면 그 작업 공간, 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
		alignEnd: boolean;
		/** 열어 둔 실험 창. 이 메뉴 밖(명령 팔레트)에서도 연다 */
		mode?: ExperimentMode | null;
		/** 라이브 화면에서 이 실험을 고른 채 관리 창을 연다. 창을 닫으면 비운다 */
		chosen?: string | null;
	} = $props();

	const LIVE = '라이브';
	const there = $derived(counterpart());
	const EXPERIMENT = '실험 ·';
	const here = $derived(workspace?.name ?? null);
	/** 옮겨 가는 곳. 처음 여는 실험은 준비에 몇 초가 걸릴 수 있어, 도착하기 전에 단추가 먼저 갈 곳을 적고 도는 표시를 둔다 */
	const place = $derived(navigating.to ? (navigating.to.params?.name ?? null) : here);
	const moving = $derived(place !== here);
	/** 단추의 글. 이름만 적으면 그것이 실험인지 알 수 없어 앞에 실험이라고 적는다 */
	const label = $derived(place === null ? LIVE : `${EXPERIMENT} ${displayName(place)}`);

	// 줄의 체크 자리는 지금 있는 곳이 아니어도 비워 두어 글의 왼쪽 끝을 맞춘다
	const CHECK = 'mt-0.5 self-start';
	// 두 줄짜리 줄: 첫 줄은 이름, 둘째 줄은 작은 흐린 글(브랜치 또는 열 수 없는 까닭)
	const ROW = 'items-start';
	// 목록 자리의 알림 줄(빈 목록, 받지 못함)
	const NOTE = 'px-2 py-1.5 text-xs text-muted-foreground';

	let open = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);

	let dialog = $state<ExperimentDialog>();
	/** 떠 있는 창이 맡은 일. 관리 창을 연 채 명령 팔레트에서 새 실험을 고를 수 있고, 창은 연 때의 일 하나만 안다. */
	let shown = $state.raw<{ mode: ExperimentMode | null; name?: string }>({ mode: null });
	$effect.pre(() => {
		const next = { mode, name: workspace?.name };
		untrack(() => {
			// 합치거나 버리는 동안 바꾸면 그 결과와 거절된 까닭을 볼 자리가 없다. 일을 마친 창이 스스로 닫는 것은 막지 않는다
			if (next.mode && dialog?.writing()) mode = shown.mode;
			else if (next.mode !== shown.mode || next.name !== shown.name) shown = next;
		});
	});

	async function closeExperiment() {
		mode = null;
		chosen = null;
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
			for (const item of got) loadLabel(item.name);
			workspaces = got;
			failed = false;
		}
	};

	onMount(() => {
		if (takeEarlyPress('workspace')) open = true;
		if (place) loadLabel(place);
	});

	$effect(() => {
		if (open) untrack(() => void load());
	});

	const current = (item: MenuWorkspaceJson): boolean => item.openable && workspace !== null && item.name === workspace.name;
</script>

{#if !workspace && !moving && page.params.id && page.route.id?.endsWith('/edit')}
	<Button size="sm" variant="outline" class="hidden lg:flex" onclick={() => mode = 'create'}>실험에서 고치기</Button>
{/if}
{#if workspace && !moving}
	<div class="ml-auto hidden shrink-0 items-center gap-1 lg:flex" role="group" aria-label="실험 바로가기">
		{#if page.route.id?.endsWith('/edit')}
			<Button size="sm" variant="ghost" onclick={() => mode = 'manage'}>편집 권한</Button>
		{/if}
		<Button size="sm" variant="ghost" href={resolve(there.live)} data-sveltekit-preload-data={false}>라이브로 이동</Button>
		<Button size="sm" variant="outline" href={resolve('/(hub)/w/[name]/changes', { name: workspace.name })} data-sveltekit-preload-data={false}>
			<Columns2Icon aria-hidden="true" />변경 비교
		</Button>
	</div>
{/if}
<DropdownMenu.Root bind:open>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button
				{...props}
				bind:ref={trigger}
				variant={place === null ? 'default' : 'secondary'}
				class="touch-target h-9 gap-2 px-4 text-base font-bold max-sm:gap-1 max-sm:px-2 {place === null ? 'min-w-28 max-sm:min-w-24' : 'max-w-60 border-selected bg-selected/10 text-foreground hover:bg-selected/20 max-sm:max-w-[44vw]'} {alignEnd ? workspace && !moving ? 'max-lg:ml-auto' : 'ml-auto' : ''}"
				title={label + ' · 실험 고르기'}
				aria-label={`${label}, 실험 고르기`}
				data-early="workspace"
				data-testid="workspace-menu"
			>
				{#if place === null}
					<span class="size-2 rounded-full bg-current" aria-hidden="true"></span>{LIVE}
				{:else}
					<GitBranchIcon class="size-4 max-sm:hidden" aria-hidden="true" />
					<span class="shrink-0">{EXPERIMENT}</span>
					<span class="min-w-0 truncate" data-testid={moving ? 'workspace-going' : 'workspace-name'}>{displayName(place)}</span>
				{/if}
				{#if moving}
					<span class="shrink-0">여는 중</span>
					<LoaderCircleIcon data-icon="inline-end" class="text-muted-foreground motion-safe:animate-spin" aria-hidden="true" data-testid="workspace-moving" />
				{:else}
					<ChevronsUpDownIcon data-icon="inline-end" class="size-4" aria-hidden="true" />
				{/if}
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<!-- 허브의 머리줄 안에서 열어 메뉴도 본문 랜드마크에 둔다. -->
	<DropdownMenu.Content align="end" class="w-64" portalProps={{ disabled: true }}
		onCloseAutoFocus={(event) => { if (mode) event.preventDefault(); }}>
		<DropdownMenu.Item>
			{#snippet child({ props })}
				<a {...props} href={resolve(there.live)} aria-current={workspace === null ? 'true' : undefined} data-testid="workspace-menu-live">
					<CheckIcon class={workspace === null ? '' : 'invisible'} aria-hidden="true" data-testid="workspace-menu-check" />
					<span class="min-w-0 truncate">{LIVE}</span>
				</a>
			{/snippet}
		</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<DropdownMenu.Group>
			<DropdownMenu.GroupHeading>실험</DropdownMenu.GroupHeading>
			{#if failed}
				<div class={NOTE}>실험 목록을 불러오지 못했습니다.</div>
				<DropdownMenu.Item
					onSelect={(event) => {
						// 메뉴를 닫지 않고 다시 받는다
						event.preventDefault();
						void load();
					}}>다시 불러오기</DropdownMenu.Item
				>
			{:else if workspaces === null}
				<div class={NOTE}>실험 목록을 불러오는 중입니다.</div>
			{:else if workspaces.length === 0}
				<div class={NOTE}>다른 실험이 없습니다.</div>
			{:else}
				{#each workspaces as item, i (i)}
					{#if item.openable}
						<DropdownMenu.Item class={ROW}>
							{#snippet child({ props })}
								<a
									{...props}
									href={resolve(there.workspace, { name: item.name })}
									data-sveltekit-preload-data="false"
									aria-current={current(item) ? 'true' : undefined}
									data-testid="workspace-menu-item"
									data-workspace-name={item.name}
								>
									<CheckIcon class="{CHECK} {current(item) ? '' : 'invisible'}" aria-hidden="true" data-testid="workspace-menu-check" />
									<span class="flex min-w-0 flex-col">
										<span class="truncate" title={displayName(item.name)} data-testid="workspace-menu-name">{displayName(item.name)}</span>
										<!-- 허브가 만든 실험은 브랜치가 이름과 같다. 같은 글을 두 번 적지 않는다 -->
										{#if item.branch !== item.name}
											<span class="truncate text-2xs text-muted-foreground" data-testid="workspace-menu-detail">{item.branch ?? '브랜치 없음'}</span>
										{/if}
									</span>
								</a>
							{/snippet}
						</DropdownMenu.Item>
					{:else}
						<DropdownMenu.Item disabled class={ROW} data-testid="workspace-menu-item" data-workspace-name={item.name}>
							<CheckIcon class="{CHECK} invisible" aria-hidden="true" />
							<span class="flex min-w-0 flex-col">
								<span class="truncate" title={displayName(item.name)} data-testid="workspace-menu-name">{displayName(item.name)}</span>
								<span class="text-2xs text-balance break-keep text-muted-foreground" data-testid="workspace-menu-detail">{item.blocked}</span>
							</span>
						</DropdownMenu.Item>
					{/if}
				{/each}
			{/if}
		</DropdownMenu.Group>
		{#if workspaces !== null || failed}
			<DropdownMenu.Separator />
			<DropdownMenu.Group aria-label="실험 만들기와 관리">
				{#if workspace}
					<DropdownMenu.Item class="min-h-9">
						{#snippet child({ props })}
							<a {...props} href={resolve('/(hub)/w/[name]/changes', { name: workspace.name })} data-sveltekit-preload-data="false" data-testid="workspace-menu-changes">
								<Columns2Icon aria-hidden="true" />바뀐 슬라이드 보기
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
	{#key shown}
		<ExperimentDialog
			bind:this={dialog}
			{mode}
			current={workspace?.name ?? null}
			{chosen}
			available={(workspaces ?? []).filter((item) => item.openable).map((item) => item.name)}
			onclose={closeExperiment}
		/>
	{/key}
{/if}
