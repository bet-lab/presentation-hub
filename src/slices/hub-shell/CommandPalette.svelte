<!--
	명령 팔레트. 페이지, 덱, 장면, 참고를 한곳에서 찾는다. 페이지를 고르면 그 페이지로 가고, 덱을 고르면 그 덱을 편집 화면에서 열고,
	장면을 고르면 그 장면을 고른 장면 화면으로 간다(장면 화면에 있어도 고른 장면이 바뀐다).
	덱 목록은 팔레트가 열릴 때마다 받는다. 받지 못하면 실패 알림을 띄우고, 알림의 다시 하기는 팔레트를 다시 열어 다시 받는다.
	나중에 받으면 그 알림을 걷는다. 작업 공간이 바뀌면 받아 둔 덱을 비우고 진행 중인 받기를 버린다(그 결과로 목록도 알림도 쓰지 않는다). 열린 채 바뀌었으면 새 작업 공간의 덱을 받는다. 장면 목록은 틀이 레이아웃에서 받아 넘긴다(장면은 세대가 바뀔 때만 바뀐다). 장면이 없으면 묶음이 없다.
	작업 공간 화면에서는 덱 목록을 그 작업 공간에서 받고, 페이지·편집 주소·장면 화면이 모두 그 작업 공간의 것이다.
-->
<script lang="ts">
	import { actionsAt, currentEditor, type EditorAction } from './editor-commands.svelte.ts';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import { tick, untrack, type ComponentProps } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import * as Command from '$hub-ui/ui/command/index.ts';
	import { useSidebar } from '$hub-ui/ui/sidebar/index.ts';
	import { PAGE_ICONS } from './page-icons.svelte.ts';
	import { LIBRARY, SCENES, PAGES, type HubPage } from './pages.values.ts';
	import { readPaletteCatalog, type PaletteItem } from './palette-items.wire.ts';
	import { loadPaletteDecks } from './palette-decks.client.ts';
	import { paletteDeckName, type PaletteDeckJson } from './palette-decks.wire.ts';
	import type { PaletteSceneJson } from './shell-generation.wire.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';

	let {
		open = $bindable(false),
		scenes,
		workspace
	}: {
		open?: boolean;
		scenes: readonly PaletteSceneJson[];
		/** 작업 공간 화면이면 그 작업 공간이다. 덱 목록과 모든 이동이 그 작업 공간 안이다. 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
	} = $props();

	// 묶음의 이름은 표의 머리와 같은 작은 라벨이다. 줄의 아이콘은 글보다 한 단 흐리다
	const GROUP =
		'**:data-command-group-heading:text-3xs **:data-command-group-heading:font-semibold **:data-command-group-heading:tracking-wide [&_[data-slot=command-item]>svg]:text-muted-foreground';
	// 가리킨 줄은 고른 것과 같은 회색 칠이다
	const ITEM = 'data-selected:bg-accent';

	// 장면 줄의 아이콘은 사이드바의 장면 페이지와 같다
	const LibraryIcon = PAGE_ICONS.library;
	const SceneIcon = PAGE_ICONS.scenes;

	// 찾는 칸(combobox)이 고를 목록(listbox)을 가리킨다. 부품은 목록 안에 Viewport 를 둘 때만 이 이름을 다는데, 이 목록은 Viewport 없이
	// 목록 자체가 굴러간다. 가리키는 이름이 없으면 읽기 프로그램이 칸과 목록을 잇지 못한다
	const LIST_ID = $props.id();

	let items = $state<PaletteItem[]>([]);
	let decks = $state<readonly PaletteDeckJson[]>([]);

	const sidebar = useSidebar();
	const editor = currentEditor();
	let palette = $state.raw<ComponentProps<typeof Command.Root>['api']>(null);
	let writable = $state(false);
	// 덱 화면에서 그 화면의 실패 알림을 걷어도 팔레트의 다시 하기는 남는다.
	const DECKS_UNREADABLE = '명령 팔레트에서 덱 목록을 읽지 못했습니다.';
	// 몇 번째로 시작한 받기인지 센다. 받기가 겹치면 마지막에 시작한 것의 결과만 쓴다(먼저 시작한 것이 늦게 끝나도 덮지 않는다)
	let started = 0;

	// fetch 는 창에 묶인 함수라 그대로 넘겨 다른 this 로 부르면 던진다. 감싸서 넘긴다.
	// 알림의 다시 하기는 팔레트가 닫혀 있을 때만 누를 수 있다(열린 동안은 대화창이 바깥의 누름과 초점을 막는다). 그래서 팔레트를 열기만 한다
	const unreadable = '명령 팔레트에서 참고 목록을 읽지 못했습니다.';

	/** 늦은 응답이 작업 공간 경계를 넘어오지 않도록 덱과 같은 호출 번호를 쓴다. */
	async function loadItems(mine: number) {
		const url = workspace === null ? resolve('/api/library') : resolve('/api/w/[name]/library', { name: workspace.name });
		const result = await fetch(url, { cache: 'no-store' })
			.then(async (response) => response.ok ? readPaletteCatalog(await response.json()) : null)
			.catch(() => null);
		if (mine !== started) return;
		const previous = open && editor.active
			? palette?.getValidItems().find((item) => item.getAttribute('aria-selected') === 'true')
			: undefined;
		items = result?.items ?? [];
		writable = result?.writable === true;
		if (result === null) showFailure(unreadable, () => { open = true; });
		else clearFailure(unreadable);

		if (!writable || !editor.active || !open) return;
		await tick();
		if (previous) {
			// 새 참고를 등록하면 부품이 검색 결과를 다시 정렬하고 다음 갱신에 첫 줄을 고른다.
			// 두 갱신이 끝난 뒤에도 사용자가 고른 줄이 유효하면 그 선택을 유지한다.
			await tick();
			await tick();
		}
		if (mine !== started || !open || !palette) return;
		const options = palette.getValidItems();
		if (previous && options.includes(previous)) {
			palette.updateSelectedToIndex(options.indexOf(previous));
		} else if (options.length === 1 && options[0].hasAttribute('data-editor-command')) {
			// 권한만 풀린 경우에는 부품이 다시 고르지 않아 단일 편집 명령의 빈 선택을 채운다.
			palette.updateSelectedToIndex(0);
		}
	}

	const load = async (): Promise<void> => {
		started += 1;
		const mine = started;
		writable = false;
		void loadItems(mine);
		const url = workspace === null ? resolve('/decks.json') : resolve('/w/[name]/decks.json', { name: workspace.name });
		const got = await loadPaletteDecks({ url, fetch: (input) => fetch(input) });
		if (mine !== started) return;
		if (got === null) {
			showFailure(DECKS_UNREADABLE, () => {
				open = true;
			});
		} else {
			decks = got;
			clearFailure(DECKS_UNREADABLE);
		}
	};

	// 작업 공간이 바뀌거나 부품이 없어지면 앞 작업 공간의 덱을 비우고, 진행 중인 받기의 결과를 버린다(늦게 와도 목록을 쓰지 않고
	// 실패 알림을 띄우지 않는다). 레이아웃이 같은 작업 공간 화면 사이에서는 이 부품이 남아 앞 작업 공간의 목록을 들고 있다.
	// 같은 작업 공간의 새 세대에 레이아웃을 다시 읽으면 작업 공간 값은 새 객체로 오지만 이름은 같다. 이름이 바뀔 때만 비운다
	const source = $derived(workspace?.name ?? null);
	$effect.pre(() => {
		void source;
		return () => {
			started += 1;
			decks = [];
			writable = false;
			items = [];
			clearFailure(DECKS_UNREADABLE);
			clearFailure(unreadable);
		};
	});

	// 열릴 때 받고, 열린 채 작업 공간이 바뀌어도(뒤로 가기 등) 새 작업 공간의 것을 받는다. 위의 비우기가 먼저 돈다
	$effect(() => {
		void source;
		if (open) untrack(() => void load());
	});

	/** Escape로 취소하면 아래 시트를 유지하고, 이동을 고르면 두 층을 닫는다. */
	function leave() {
		open = false;
		sidebar.setOpenMobile(false);
	}

	const go = (target: HubPage): void => {
		leave();
		void goto(workspace === null ? resolve(target.route.live.id) : resolve(target.route.workspace.id, { name: workspace.name }));
	};

	const edit = (deck: PaletteDeckJson): void => {
		leave();
		void goto(workspace === null
			? resolve('/(hub)/(live)/decks/[id]/edit', { id: deck.id })
			: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace.name, id: deck.id }));
	};

	/** 대화창을 닫은 뒤 편집기에 키보드 초점을 넘긴다. */
	async function run({ name, reads }: { name: EditorAction; reads: boolean }) {
		if (!writable && !reads) return;
		leave();
		await tick();
		editor.send(name);
	}

	/** 팔레트에서 같은 화면의 다른 항목을 고르면 보기를 바꿀 뿐이다. */
	const selectItem = (id: string): void => {
		leave();
		const search = `?item=${encodeURIComponent(id)}` as const;
		const same = LIBRARY.route.holds(page.route.id);
		void goto(workspace === null
			? resolve(`/(hub)/(live)/library${search}`)
			: resolve(`/(hub)/w/[name]/library${search}`, { name: workspace.name }),
			{ replace: same, shallow: same, reset: !same });
	};

	const pick = (scene: PaletteSceneJson): void => {
		leave();
		const same = SCENES.route.holds(page.route.id);
		void goto(workspace === null
			? resolve(`/(hub)/(live)/scenes${scene.search}`)
			: resolve(`/(hub)/w/[name]/scenes${scene.search}`, { name: workspace.name }),
			{ replace: same, shallow: same, reset: !same });
	};
</script>

<!-- 뜬 것은 그림자와 선으로 선다. 찾는 칸의 바탕은 대화창과 같은 면이다 -->
<!-- 닫힌 팔레트의 제목과 설명이 본문 밖에 남지 않도록 대화창 안에서만 그린다. -->
<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false}
		class="top-1/3 translate-y-0 overflow-hidden rounded-xl! p-0 shadow-lg ring-border **:data-[slot=input-group]:bg-transparent sm:max-w-lg">
		<Dialog.Header class="sr-only">
			<Dialog.Title>명령 팔레트</Dialog.Title>
			<Dialog.Description>페이지, 덱, 장면, 참고를 찾습니다.</Dialog.Description>
		</Dialog.Header>
		<Command.Root bind:api={palette}>
			<Command.Input placeholder="페이지, 덱, 장면, 참고 찾기" aria-controls={LIST_ID} />
			<Command.List id={LIST_ID} aria-label="페이지, 덱, 장면, 참고">
				<Command.Empty>찾는 것이 없습니다.</Command.Empty>
				{#if editor.active}
					<Command.Group heading="편집" class={GROUP}>
						{#each actionsAt(page.route.id) as action (action.name)}
							<Command.Item data-editor-command={action.name} value={'edit ' + action.name} keywords={[action.label]} class={ITEM}
								disabled={!writable && !action.reads} onSelect={() => void run(action)}>{action.label}</Command.Item>
						{/each}
					</Command.Group>
				{/if}
				<Command.Group heading="페이지" class={GROUP}>
					{#each PAGES as item (item.id.name)}
						{@const Icon = PAGE_ICONS[item.id.name]}
						<Command.Item value={`page ${item.id.name}`} keywords={[item.label]} onSelect={() => go(item)} class={ITEM}>
							<Icon />
							<span>{item.label}</span>
						</Command.Item>
					{/each}
				</Command.Group>
				<Command.Group heading="덱" class={GROUP}>
					{#each decks as deck (deck.id)}
						<Command.Item value={`deck ${deck.id}`} keywords={[deck.title, deck.id]} onSelect={() => edit(deck)} class={ITEM}>
							<PresentationIcon />
							<span class="sr-only">덱 편집</span>
							<span class="min-w-0 flex-1 truncate">{paletteDeckName(deck)}</span>
							<span class="shrink-0 font-mono text-2xs text-muted-foreground">{deck.id}</span>
						</Command.Item>
					{/each}
				</Command.Group>
				{#if scenes.length > 0}
					<Command.Group heading="장면" class={GROUP}>
						{#each scenes as scene (scene.id)}
							<Command.Item value={`scene ${scene.id}`} keywords={[scene.id]} onSelect={() => pick(scene)} class={ITEM}>
								<SceneIcon />
								<span class="min-w-0 flex-1 truncate font-mono">{scene.id}</span>
							</Command.Item>
						{/each}
					</Command.Group>
				{/if}
				{#if items.length}
					<Command.Group heading="참고" class={GROUP}>
						{#each items as item (item.id)}
							<Command.Item value={`item ${item.id}`} keywords={[item.title, ...item.tags]} onSelect={() => selectItem(item.id)} class={ITEM}>
								<LibraryIcon />
								<span class="min-w-0 flex-1 truncate">{item.title}</span>
								<span class="max-w-1/2 truncate font-mono text-2xs text-muted-foreground">{item.id}</span>
							</Command.Item>
						{/each}
					</Command.Group>
				{/if}
			</Command.List>
		</Command.Root>
	</Dialog.Content>
</Dialog.Root>
