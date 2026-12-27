<!--
	명령 팔레트. 페이지, 동작, 덱, 장면, 참고, 테마를 한곳에서 찾는다. 치기 전에는 최근에 고친 덱, 동작, 페이지만 두고 나머지는 치기 시작하면 보인다
	(전부 두면 백 줄이 넘어 찾던 덱이 목록 아래로 밀린다). 편집 화면에서는 그 앞에 편집 명령이 선다. 동작은 틀이 지어 넘기고(palette-actions.svelte.ts), 고르면 닫은 뒤 한다. 페이지를 고르면 그 페이지로 가고, 덱을 고르면 그 덱을 편집 화면에서 열고,
	장면을 고르면 그 장면을 고른 장면 화면으로 간다(장면 화면에 있어도 고른 장면이 바뀐다). 장면 화면이 없는 라이브에서는 장면을 찾지 않는다.
	덱과 참고 목록은 팔레트가 열릴 때마다 받는다. 받는 동안과 받지 못했을 때는 그 묶음에 그렇다고 적은 줄을 두고, 실패한 줄을 고르면
	닫지 않고 다시 받는다. 이 줄은 찾는 말과 상관없이 남으므로, 「찾는 것이 없습니다」는 모든 목록을 받은 뒤에만 나온다. 앞서 받은 목록이 있으면 그대로 두고 조용히 다시 받는다.
	작업 공간이 바뀌면 받아 둔 목록을 비우고 진행 중인 받기를 버린다(그 결과는 쓰지 않는다). 열린 채 바뀌었으면 새 작업 공간의 것을 받는다. 장면 목록과 그 형편은 틀이 레이아웃에서 받아 넘긴다(장면은 세대가 바뀔 때만 바뀐다). 장면이 없으면 묶음이 없다.
	작업 공간 화면에서는 덱 목록을 그 작업 공간에서 받고, 페이지·편집 주소·장면 화면이 모두 그 작업 공간의 것이다.
-->
<script lang="ts">
	import { actionsAt, currentEditor, type EditorAction } from './editor-commands.svelte.ts';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import { tick, untrack, type ComponentProps } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import * as Command from '$hub-ui/ui/command/index.ts';
	import { useSidebar } from '$hub-ui/ui/sidebar/index.ts';
	import { PAGE_ICONS } from './page-icons.svelte.ts';
	import { keepMove, openMove } from './detail-view.svelte.ts';
	import { DECKS, LIBRARY, SCENES, THEMES, pageAt, pagesIn, type HubPage } from './pages.values.ts';
	import type { PaletteAction } from './palette-actions.svelte.ts';
	import { paletteItemKind, readPaletteCatalog, type PaletteItem, type PaletteTheme } from './palette-items.wire.ts';
	import { statusOf, type ListState } from './palette-lists.values.ts';
	import { paletteScore } from './palette-search.values.ts';
	import { loadPaletteDecks } from './palette-decks.client.ts';
	import { paletteDeckName, recentDecks, type PaletteDeckJson } from './palette-decks.wire.ts';
	import type { PaletteSceneJson } from './shell-generation.wire.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import { ViewQuery } from './view-query.values.ts';
	import { currentViewSearch } from './view-state.svelte.ts';

	let {
		open = $bindable(false),
		actions,
		scenes,
		sceneList,
		onscenes,
		workspace
	}: {
		open?: boolean;
		/** 「동작」 묶음의 줄. 받은 차례대로 그린다 */
		actions: readonly PaletteAction[];
		scenes: readonly PaletteSceneJson[];
		/** 틀이 장면 목록을 받는 중인지, 받았는지, 받지 못했는지 */
		sceneList: ListState;
		/** 장면 목록을 다시 받게 한다 */
		onscenes: () => void;
		/** 작업 공간 화면이면 그 작업 공간이다. 덱 목록과 모든 이동이 그 작업 공간 안이다. 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
	} = $props();

	// 묶음의 이름은 표의 머리와 같은 작은 라벨이다. 줄의 아이콘은 글보다 한 단 흐리다
	const GROUP =
		'**:data-command-group-heading:text-3xs **:data-command-group-heading:font-semibold **:data-command-group-heading:tracking-wide [&_[data-slot=command-item]>svg]:text-muted-foreground';
	// 가리킨 줄은 고른 것과 같은 회색 칠이다
	const ITEM = 'data-selected:bg-accent [@media(hover:none)]:min-h-11';
	// 목록의 형편을 적은 줄의 값은 이 말로 시작한다. 찾는 말과 상관없이 남는다
	const STATUS = 'status ';
	const score: typeof paletteScore = (value, search, keywords) => value.startsWith(STATUS) ? 0.001 : paletteScore(value, search, keywords);

	// 장면 줄의 아이콘은 사이드바의 장면 페이지와 같다
	const LibraryIcon = PAGE_ICONS.library;
	const SceneIcon = PAGE_ICONS.scenes;
	const ThemeIcon = PAGE_ICONS.themes;
	/** 참고와 테마는 한 답에 함께 온다 */
	const CATALOG = '참고와 테마';

	// 찾는 칸(combobox)이 고를 목록(listbox)을 가리킨다. 부품은 목록 안에 Viewport 를 둘 때만 이 이름을 다는데, 이 목록은 Viewport 없이
	// 목록 자체가 굴러간다. 가리키는 이름이 없으면 읽기 프로그램이 칸과 목록을 잇지 못한다
	const LIST_ID = $props.id();

	let items = $state<PaletteItem[]>([]);
	let themes = $state<PaletteTheme[]>([]);
	let decks = $state<readonly PaletteDeckJson[]>([]);
	let itemList = $state<ListState>('loading');
	let deckList = $state<ListState>('loading');
	/** 다 받지 못한 목록. 읽기 프로그램에는 따로 읽어 준다(초점은 찾는 칸에 있어 줄이 바뀐 것을 알지 못한다) */
	const unready = $derived([
		{ name: '덱', state: deckList, retry: () => void load() },
		...(workspace === null ? [] : [{ name: SCENES.label, state: sceneList, retry: onscenes }]),
		{ name: CATALOG, state: itemList, retry: () => void load() }
	].filter(({ state }) => state !== 'ready'));

	const sidebar = useSidebar();
	const editor = currentEditor();
	let palette = $state.raw<ComponentProps<typeof Command.Root>['api']>(null);
	let words = $state('');
	const searching = $derived(words !== '');
	/** 치기 전에 보일 덱의 수. 목록을 굴리지 않고 동작까지 보인다 */
	const RECENT = 5;
	/** 지금 고치는 덱은 다시 열 일이 없어 뺀다 */
	const recent = $derived.by(() => {
		const here = pageAt(page.route.id) === DECKS ? page.params.id : undefined;
		return recentDecks(decks.filter(({ id }) => id !== here), RECENT);
	});
	/** 줄로 보이는 형편. 치기 전에는 덱 목록만 쓴다 */
	const told = $derived(searching ? unready : unready.filter(({ name }) => name === '덱'));
	let writable = $state(false);
	// 몇 번째로 시작한 받기인지 센다. 받기가 겹치면 마지막에 시작한 것의 결과만 쓴다(먼저 시작한 것이 늦게 끝나도 덮지 않는다)
	let started = 0;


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
		if (result !== null) ({ items, themes } = result);
		itemList = result === null ? 'failed' : 'ready';
		writable = result?.writable === true;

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
		// 앞서 받은 목록은 보이는 채로 다시 받는다
		if (itemList === 'failed') itemList = 'loading';
		if (deckList === 'failed') deckList = 'loading';
		void loadItems(mine);
		const url = workspace === null ? resolve('/decks.json') : resolve('/w/[name]/decks.json', { name: workspace.name });
		// fetch 는 창에 묶인 함수라 그대로 넘겨 다른 this 로 부르면 던진다. 감싸서 넘긴다
		const got = await loadPaletteDecks({ url, fetch: (input) => fetch(input) });
		if (mine !== started) return;
		// 받은 덱은 맨 앞에 선다. 고르기를 옮기지 않았으면 첫 줄이 된 덱을 고른다
		const untouched = palette?.getValidItems()[0]?.getAttribute('aria-selected') === 'true';
		if (got !== null) decks = got;
		deckList = got === null ? 'failed' : 'ready';
		if (searching || !untouched) return;
		await tick();
		if (mine === started && open) palette?.updateSelectedToIndex(0);
	};

	// 작업 공간이 바뀌거나 부품이 없어지면 앞 작업 공간의 덱을 비우고, 진행 중인 받기의 결과를 버린다(늦게 와도 쓰지 않는다). 레이아웃이 같은 작업 공간 화면 사이에서는 이 부품이 남아 앞 작업 공간의 목록을 들고 있다.
	// 같은 작업 공간의 새 세대에 레이아웃을 다시 읽으면 작업 공간 값은 새 객체로 오지만 이름은 같다. 이름이 바뀔 때만 비운다
	const source = $derived(workspace?.name ?? null);
	$effect.pre(() => {
		void source;
		return () => {
			started += 1;
			decks = [];
			deckList = 'loading';
			writable = false;
			items = [];
			themes = [];
			itemList = 'loading';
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

	/** 대화창을 닫은 뒤에 한다. 동작이 여는 창이 초점을 가져간다. */
	async function act(action: PaletteAction) {
		leave();
		await tick();
		action.run();
	}

	/** 그 화면에 이미 있으면 보던 덱, 화면비, 거르개를 지키고 고른 것만 바꾼다. drop 은 앞에 고른 것에만 맞는 이름이다. */
	const choose = (same: boolean, name: string, id: string, drop: readonly string[] = []) =>
		drop.reduce((query, old) => query.with(old, null), ViewQuery.of(same ? currentViewSearch() : '')).with(name, id).search;

	const selectTheme = (id: string): void => {
		leave();
		const same = THEMES.route.is(page.route.id);
		const search = choose(same, 'theme', id, ['request']);
		void goto(workspace === null
			? resolve(`/(hub)/(live)/themes${search}`)
			: resolve(`/(hub)/w/[name]/themes${search}`, { name: workspace.name }),
			same ? keepMove() : undefined);
	};

	/** 보던 묶음에 없는 참고일 수 있어 묶음은 비운다. */
	const selectItem = (id: string): void => {
		leave();
		const same = LIBRARY.route.is(page.route.id);
		const search = choose(same, 'item', id, ['set', 'piece', 'sheet', 'member', 'request']);
		void goto(workspace === null
			? resolve(`/(hub)/(live)/library${search}`)
			: resolve(`/(hub)/w/[name]/library${search}`, { name: workspace.name }),
			same ? openMove(['item']) : undefined);
	};

	/** 장면 화면이 같은 이름(scene)으로 고른 장면을 읽는다. */
	const pick = (scene: PaletteSceneJson, name: string): void => {
		leave();
		const same = SCENES.route.is(page.route.id);
		const search = choose(same, 'scene', scene.id);
		void goto(resolve(`/(hub)/w/[name]/scenes${search}`, { name }), same ? keepMove() : undefined);
	};
	/** 찾을 수 있는 것 */
	const kinds = $derived(workspace === null ? '동작, 테마, 페이지, 덱, 참고' : '동작, 테마, 페이지, 덱, 슬라이드 코드, 참고');
</script>

<!--
	다 받지 못한 목록의 형편. 고르면 그 목록을 다시 받고 팔레트는 열린 채로 둔다. 찾는 말이 없으면 최근 덱의 끝에 덱 목록의 것만, 있으면 찾은 것이
	먼저 골라지게 모든 묶음의 뒤에 모두 둔다.
	부품은 찾는 말에 맞춰 줄을 다시 늘어놓으며 줄의 요소를 옮긴다. 줄을 div로 싸면 옮겨지는 것이 그 div라, 목록에서 빠질 때 함께 지워진다.
	싸지 않으면 Svelte가 옮겨진 줄을 찾지 못해 없어진 덱이나 지난 실패 줄이 남는다
-->
{#snippet status()}
	{#each told as list (list.name)}
		<div>
			<!-- 값에 형편을 넣는다. 받는 중이던 줄이 실패한 줄로 바뀌면 부품이 새 줄로 알고 다시 골라 준다 -->
			<Command.Item value={`${STATUS}${list.name} ${list.state} ${searching}`} disabled={list.state === 'loading'} onSelect={list.retry}
				class={[ITEM, list.state === 'loading' && 'text-muted-foreground data-disabled:opacity-100']}>
				{#if list.state === 'failed'}<CircleAlertIcon class="text-destructive!" />{/if}
				<span class="min-w-0 flex-1">{statusOf(list.name, list.state)}</span>
				{#if list.state === 'failed'}<span class="shrink-0 font-medium underline underline-offset-2">다시 불러오기</span>{/if}
			</Command.Item>
		</div>
	{/each}
{/snippet}

{#snippet pages()}
	<Command.Group heading="페이지" class={GROUP}>
		{#each pagesIn(workspace === null ? 'live' : 'workspace') as item (item.id.name)}
			{@const Icon = PAGE_ICONS[item.id.name]}
			<Command.Item value={`page ${item.id.name}`} keywords={[item.label]} onSelect={() => go(item)} class={ITEM}>
				<Icon />
				<span>{item.label}</span>
			</Command.Item>
		{/each}
	</Command.Group>
{/snippet}

{#snippet does()}
	<Command.Group heading="동작" class={GROUP}>
		{#each actions as action (action.name)}
			<div>
				<!-- 쓸 수 있는지 아직 모르면 막지 않는다. 받는 화면이 권한을 다시 확인한다 -->
				<Command.Item value={`action ${action.name}`} keywords={[action.label, ...action.words]} class={ITEM}
					disabled={action.writes && itemList === 'ready' && !writable} onSelect={() => void act(action)}>
					<action.Icon />
					<span>{action.label}</span>
				</Command.Item>
			</div>
		{/each}
	</Command.Group>
{/snippet}

{#snippet deckRows(list: readonly PaletteDeckJson[])}
	{#each list as deck (deck.id)}
		<div>
			<Command.Item value={`deck ${deck.id}`} keywords={[deck.title, deck.id]} onSelect={() => edit(deck)} class={ITEM}>
				<PresentationIcon />
				<span class="sr-only">덱 편집</span>
				<span class="min-w-0 flex-1 truncate">{paletteDeckName(deck)}</span>
				<span class="shrink-0 font-mono text-2xs text-muted-foreground">{deck.id}</span>
			</Command.Item>
		</div>
	{/each}
{/snippet}

<!-- 뜬 것은 그림자와 선으로 선다. 찾는 칸의 바탕은 대화창과 같은 면이다 -->
<!-- 닫힌 팔레트의 제목과 설명이 본문 밖에 남지 않도록 대화창 안에서만 그린다. -->
<Dialog.Root bind:open onOpenChangeComplete={(opened) => { if (!opened) words = ''; }}>
	<Dialog.Content showCloseButton={false}
		class="top-1/3 translate-y-0 overflow-hidden rounded-xl! p-0 shadow-lg ring-border **:data-[slot=input-group]:bg-transparent sm:max-w-lg">
		<Dialog.Header class="sr-only">
			<Dialog.Title>명령 팔레트</Dialog.Title>
			<Dialog.Description>{kinds}를 찾습니다.</Dialog.Description>
		</Dialog.Header>
		<p role="status" class="sr-only">{told.map(({ name, state }) => statusOf(name, state)).join(' ')}</p>
		<Command.Root bind:api={palette} filter={score}>
			<Command.Input bind:value={words} placeholder="{kinds} 찾기" aria-controls={LIST_ID} />
			<Command.List id={LIST_ID} aria-label={kinds}>
				<Command.Empty>찾는 것이 없습니다.</Command.Empty>
				{#if editor.active}
					<Command.Group heading="편집" class={GROUP}>
						{#each actionsAt(page.route.id) as action (action.name)}
							<Command.Item data-editor-command={action.name} value={'edit ' + action.name} keywords={[action.label]} class={ITEM}
								disabled={!writable && !action.reads} onSelect={() => void run(action)}>{action.label}</Command.Item>
						{/each}
					</Command.Group>
				{/if}
				{#if searching}
					{@render pages()}
					{@render does()}
					{#if decks.length > 0}
						<Command.Group heading="덱" class={GROUP}>{@render deckRows(decks)}</Command.Group>
					{/if}
					{#if workspace !== null && scenes.length > 0}
						<Command.Group heading={SCENES.label} class={GROUP}>
							{#each scenes as scene (scene.id)}
								<div>
									<Command.Item value={`scene ${scene.id}`} keywords={[scene.name, scene.id]} onSelect={() => pick(scene, workspace.name)} class={ITEM}>
										<SceneIcon />
										<span class="min-w-0 flex-1 truncate">{scene.name}</span>
										<span class="shrink-0 font-mono text-2xs text-muted-foreground">{scene.id}</span>
									</Command.Item>
								</div>
							{/each}
						</Command.Group>
					{/if}
					{#if items.length > 0}
						<Command.Group heading="참고" class={GROUP}>
							{#each items as item (item.id)}
								<div>
									<!-- id 는 보이지 않아도 값에 있어 그것으로도 찾는다 -->
									<Command.Item value={`item ${item.id}`} keywords={[item.title, ...item.tags]} onSelect={() => selectItem(item.id)} class={ITEM}>
										<LibraryIcon />
										<span class="min-w-0 flex-1 truncate">{item.title}</span>
										<span class="shrink-0 text-2xs text-muted-foreground">{paletteItemKind(item.id)}</span>
									</Command.Item>
								</div>
							{/each}
						</Command.Group>
					{/if}
					{#if themes.length > 0}
						<Command.Group heading="테마" class={GROUP}>
							{#each themes as theme (theme.id)}
								<div>
									<Command.Item value={`theme ${theme.id}`} keywords={[theme.name, theme.id]} onSelect={() => selectTheme(theme.id)} class={ITEM}>
										<ThemeIcon />
										<span class="min-w-0 flex-1 truncate">{theme.name}</span>
										<span class="shrink-0 font-mono text-2xs text-muted-foreground">{theme.id}</span>
									</Command.Item>
								</div>
							{/each}
						</Command.Group>
					{/if}
					{#if told.length > 0}
						<Command.Group value="status" class={GROUP}>{@render status()}</Command.Group>
					{/if}
				{:else}
					{#if recent.length > 0 || told.length > 0}
						<Command.Group heading="최근 덱" class={GROUP}>{@render deckRows(recent)}{@render status()}</Command.Group>
					{/if}
					{@render does()}
					{@render pages()}
				{/if}
			</Command.List>
		</Command.Root>
	</Dialog.Content>
</Dialog.Root>
