<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import PickBar from '$hub-ui/parts/PickBar.svelte';
	import PickButton from '$hub-ui/parts/PickButton.svelte';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { assetCatalog, assetUsers, kinds, type AssetCatalog } from './asset-screen.client.ts';
	import { readDeckTitles } from './deck-titles.wire.ts';
	import { panelEscape } from './keyboard.client.ts';
	import { isGreeting, watchHold, watchMissed } from './library-events.client.ts';
	import { attachList, present, removeAssets, settleOnLoad } from './removal.svelte.ts';
	import { openEvents, type Events } from './shared-events.client.ts';
	import AssetPicture from './AssetPicture.svelte';
	import AssetDetail from './AssetDetail.svelte';
	import AssetGuide from './AssetGuide.svelte';
	import ExampleDetail from './ExampleDetail.svelte';
	import ExtractAsset from './ExtractAsset.svelte';
	import UploadAsset from './UploadAsset.svelte';

	let { requests, api, examples: examplesUrl, eventsUrl, move, library, decks, themes, search }: {
		api: string; examples: string; themes: string; eventsUrl: string; move: (search: '' | `?${string}`) => Promise<void>; library: string; decks: string; search: string;
		requests: import('svelte').Snippet<[{ item: string }, boolean | null, import('./pictures.client.ts').RequestStill | undefined]>;
	} = $props();
	let catalog = $state.raw<AssetCatalog>();
	let failure = $state('');
	let disconnected = $state(false);
	let request: AbortController | undefined;
	const ANSWER_MS = 60_000;
	let events: Events | undefined;
	let message = $state('');
	const query = $derived(new SvelteURLSearchParams(search));
	const from = $derived(query.get('from'));
	const assets = $derived(catalog ? present(api, { items: catalog.assets, sets: [] }).items : []);
	const selected = $derived(assets.find((item) => item.id === query.get('item')));
	const opened = $derived(selected !== undefined);
	let deckTitles = $state.raw<ReadonlyMap<string, string>>(new Map());
	const uploading = $derived(query.has('upload'));
	const adding = $derived(uploading || from !== null || query.has('new'));
	const example = $derived(query.get('example'));
	/** 목록 대신 쓰는 법이나 예제를 보인다. */
	const learning = $derived(!adding && (example !== null || query.has('guide') || (!!catalog && !assets.length)));
	/** 애셋도 쓰기 권한도 없다. 휴대폰에서는 상태의 글이 한 줄, 단추가 한 줄을 채운다 */
	const locked = $derived(!!catalog && !catalog.writable && !assets.length);
	const blocked = $derived(!!failure || disconnected);
	const writable = $derived(!!catalog?.writable && !blocked);
	let panel: HTMLDivElement | undefined = $state();
	let grid: HTMLDivElement | undefined = $state();
	/** 도구 줄의 높이. 옆에 붙는 상세가 그 아래에 선다. */
	let toolbar = $state(0);
	let add: HTMLButtonElement | null = $state(null);
	let upload: HTMLButtonElement | null = $state(null);
	let help: HTMLButtonElement | null = $state(null);
	let filter = $state('');
	let text = $state('');
	const available = $derived(new Set<string | undefined>(assets.map((item) => item.detail?.kind)));
	const titles = $derived(new Map(catalog?.items.map((item) => [item.id, item.title])));
	const term = $derived(text.trim().toLowerCase());
	const visible = $derived(assets.filter((asset) => (!filter || asset.detail?.kind === filter) &&
		[asset.title, asset.id, asset.from, titles.get(asset.from), ...asset.tags].join(' ').toLowerCase().includes(term)));

	/** 쓰는 곳이 있는 애셋은 고를 수 없고, 카드에 그곳을 적는다. */
	const users = $derived(new Map(assets.map((asset) => [asset.id, catalog ? assetUsers(catalog, asset, deckTitles) : null])));
	const free = $derived(new Set(assets.filter(({ id }) => users.get(id) === null).map(({ id }) => id)));
	type Pick = { id: string; title: string; tag: string };
	/** 고를 때 본 판이다. 그 뒤에 바뀌었거나 쓰는 곳이 생겼으면 서버가 모두 남긴다. */
	let picked = $state.raw<readonly Pick[]>([]);
	const chosen = $derived(new Set(picked.map(({ id }) => id)));
	const rest = $derived(visible.filter(({ id }) => free.has(id) && !chosen.has(id)));
	const pick = (added: readonly { id: string; title: string }[]) => {
		picked = [...picked, ...added.flatMap(({ id, title }) => {
			const tag = catalog?.tags.get('items/' + id);
			return tag ? [{ id, title, tag }] : [];
		})];
	};
	const drop = (id: string) => { picked = picked.filter((other) => other.id !== id); };

	// 초점이 있던 단추가 없어지면 그 카드에, 카드까지 없어지면 목록에, 목록까지 없어지면 본문에 초점을 둔다.
	$effect.pre(() => {
		void [visible, free, writable, picked];
		const held = document.activeElement;
		if (!held || !grid?.contains(held)) return;
		const card = held.closest('article')?.querySelector<HTMLElement>('[data-asset]');
		void tick().then(() => {
			if (held.isConnected || document.activeElement !== document.body) return;
			(card?.isConnected ? card : grid ?? document.querySelector('main'))?.focus({ preventScroll: true });
		});
	});

	/** 고르기 줄이 사라지므로 초점을 목록에 둔다. 목록까지 비면 본문이다. */
	async function clear() {
		picked = [];
		await tick();
		(grid ?? document.querySelector('main'))?.focus({ preventScroll: true });
	}

	async function removeChosen() {
		const sent = picked;
		// 열어 둔 상세의 애셋도 지우면 상세를 닫는다. 두면 없는 애셋을 찾는 주소가 남는다.
		if (selected && chosen.has(selected.id)) void move('');
		void clear();
		const cleared = picked;
		const again = await removeAssets(api, sent);
		// 기다리는 동안 다른 것을 고르기 시작했으면, 앞에 고른 것을 거기에 섞지 않는다.
		if (picked === cleared) picked = again;
	}

	const missed = watchMissed(() => { void reload(); });
	let reading: Promise<unknown> | undefined;
	/** 겹치면 앞 조회를 끊는다. 부른 쪽이 새 목록을 보고 이어서 일하도록 마지막에 시작한 조회까지 기다린다. */
	async function reload() {
		reading = missed.reading(load());
		let seen;
		do await (seen = reading);
		while (seen !== reading);
	}
	const changed = (event: Event) => { if (!isGreeting(event)) void reload(); };

	/** 읽기 시작한 때의 알림 판을 돌려준다. 읽지 못했으면 null이다. */
	async function load(): Promise<string | null> {
		request?.abort();
		const current = request = new AbortController();
		const settle = settleOnLoad();
		try {
			const response = await fetch(api, { signal: AbortSignal.any([current.signal, AbortSignal.timeout(ANSWER_MS)]), cache: 'no-store' });
			const next = response.ok && assetCatalog(await response.json());
			if (!next) throw new Error();
			if (current.signal.aborted) return null;
			catalog = next;
			settle();
			failure = '';
			if (events?.readyState === EventSource.OPEN) disconnected = false;
			return response.headers.get('X-Hub-Event-Revision');
		} catch {
			if (!current.signal.aborted) failure = '애셋 목록을 불러오지 못했습니다.';
			return null;
		}
	}

	// 덱 이름은 상세와 쓰는 곳에 적는다. 목록을 다시 읽을 때마다 함께 맞추고, 읽지 못하면 앞의 이름이나 id 로 보인다.
	const named = $derived(opened || !!catalog?.deckMedia.length);
	$effect(() => {
		if (!named || !catalog) return;
		const controller = new AbortController();
		fetch(decks + '.json', { signal: controller.signal, cache: 'no-store' }).then(async (response) => {
			deckTitles = (response.ok && readDeckTitles(await response.json())) || deckTitles;
		}).catch(() => {});
		return () => controller.abort();
	});

	let examples = $state.raw<AssetCatalog>();
	let examplesFailure = $state('');
	async function loadExamples() {
		try {
			const response = await fetch(examplesUrl, { signal: AbortSignal.timeout(ANSWER_MS), cache: 'no-store' });
			examples = (response.ok && assetCatalog(await response.json())) || undefined;
			examplesFailure = examples ? '' : '예제를 불러오지 못했습니다.';
		} catch { examplesFailure = '예제를 불러오지 못했습니다.'; }
	}
	// 예제는 허브와 함께 바뀌므로 쓰는 법을 처음 볼 때 한 번만 읽는다.
	let asked = false;
	$effect(() => {
		if (!learning || asked) return;
		asked = true;
		void loadExamples();
	});

	function offline() {
		disconnected = true;
		events?.close();
	}

	function connect() {
		events?.close();
		events = openEvents(eventsUrl);
		events.addEventListener('subscribed', missed.subscribed);
		events.addEventListener('decks', changed);
		events.addEventListener('library', changed);
		events.addEventListener('error', () => disconnected = true);
		events.addEventListener('open', () => {
			if (disconnected) void reload();
		});
	}

	onMount(() => {
		connect();
		void reload();
		// 커밋과 겹친 조회는 실패할 수 있다. 다시 읽을 때까지는 마지막 목록이 알린 잠금을 믿고 계속 확인한다.
		const settle = watchHold(() => catalog?.held === true, reload);
		const detach = attachList(api, reload);
		return () => { left = true; detach(); settle(); request?.abort(); events?.close(); };
	});

	const tile = (id?: string) => Array.from(grid?.querySelectorAll<HTMLElement>('[data-asset]') ?? []).find(({ dataset }) => dataset.asset === id);

	/** 넓은 창에서는 상세가 열려 줄이 다시 짜여도 고른 카드가 보이게 하고, 한 열로 이어지는 좁은 창에서는 상세의 머리로 간다. */
	function show() {
		panel?.focus({ preventScroll: true });
		if (selected && matchMedia('(width >= 64rem)').matches) tile(selected.id)?.closest('article')?.scrollIntoView({ block: 'nearest' });
		else panel?.scrollIntoView({ block: 'start' });
	}

	let left = false;
	const place = () => ({ example, guide: query.has('guide'), list: !adding && !query.has('item') });
	type Place = ReturnType<typeof place>;
	/** 예제나 쓰는 법을 닫고 목록이나 쓰는 법으로 돌아왔는가. */
	const returned = (from: Place, to: Place) => to.list && to.example === null && (from.example !== null || (from.guide && !to.guide));

	// 닫기 단추, Esc와 브라우저의 뒤로 가기가 같은 자리로 돌아간다. 카드와 단추는 닫은 뒤에 다시 만들어진다.
	let seen: Place = { example: null, guide: false, list: true };
	$effect(() => {
		const from = seen;
		seen = place();
		if (!returned(from, seen)) return;
		void tick().then(() => {
			const card = from.example !== null && document.querySelector<HTMLElement>(`[data-example="${CSS.escape(from.example)}"]`);
			(card || (help ?? add))?.focus();
		});
	});

	/** 상세의 주소만 바꾸고 돌아올 때 선택했던 타일이나 눌렀던 단추로 초점을 복원한다. */
	async function view(value: '' | `?${string}`, saved = false) {
		const previous = selected?.id;
		const uploaded = uploading;
		const from = place();
		message = saved ? '애셋을 저장했습니다.' : '';
		if (saved) { filter = ''; text = ''; await reload(); }
		// 목록을 다시 읽는 사이 다른 화면으로 갔으면 그 화면의 주소를 바꾸지 않는다
		if (left) return;
		await move(value);
		await tick();
		if (returned(from, place())) return;
		if (value) show();
		else (tile(previous) ?? (uploaded ? upload : add))?.focus();
	}

	/** 내 목록에서 예제를 연다. 방금 가져온 것이면 거르개에 가리지 않게 한다. */
	async function own(id: string, added?: true) {
		if (added) filter = text = '';
		await view(`?item=${id}`);
		if (added) message = '애셋을 저장했습니다.';
	}

	// 주소로 바로 열거나 새로 고친 상세도 첫 목록이 오면 보인다. 그사이 다른 것을 누르고 있으면 초점을 빼앗지 않는다.
	let arrived = false;
	$effect(() => {
		if (!catalog || arrived) return;
		arrived = true;
		if (selected && document.activeElement === document.body) void tick().then(show);
	});

	/** 상세를 닫고, 지운 자리에 올 타일로 초점을 옮긴다. */
	async function leave() {
		if (selected) drop(selected.id);
		const at = visible.findIndex((asset) => asset === selected);
		const next = visible[at + 1] ?? visible[at - 1];
		await view('');
		(tile(next?.id) ?? upload)?.focus();
	}

	/** 예제를 닫으면 예제를 연 쓰는 법으로 돌아간다. 애셋이 없으면 목록이 곧 쓰는 법이다. */
	const back = $derived(query.has('guide') ? '?guide=1' : '');

	function escape(event: KeyboardEvent) {
		if (adding || !(selected || example !== null || query.has('guide')) || !panelEscape(event)) return;
		event.preventDefault();
		void view(example === null ? '' : back);
	}
</script>

<svelte:window onkeydown={escape} onoffline={offline} ononline={connect} />

<div class="flex min-h-body min-w-0 flex-col wrap-anywhere break-keep" data-library>
{#if !adding && !(learning && (example !== null || assets.length))}
	<Toolbar wrap bind:height={toolbar} status={message || (catalog && !catalog.writable ? '읽기 전용' : '')}
		class={locked ? 'max-sm:[&>[role=status]]:flex-none' : undefined} endClass={locked ? 'max-sm:w-full max-sm:[&>button]:flex-1 max-sm:[&>button]:transition-colors' : undefined}>
		<SearchField label="애셋 검색" placeholder="제목, 태그, 원본 검색" bind:value={text} />
		<div role="group" aria-label="애셋 종류" class="flex flex-wrap gap-1">
			<ToggleButton variant="ghost" pressed={!filter} onclick={() => filter = ''}>전체</ToggleButton>
			{#each Object.entries(kinds) as [kind, name] (kind)}
				{#if available.has(kind)}
					<ToggleButton variant="ghost" pressed={filter === kind} onclick={() => filter = kind}>{name}</ToggleButton>
				{/if}
			{/each}
		</div>
		{#if text || filter}
			<Button variant="outline" onclick={() => { text = ''; filter = ''; }}>필터 초기화</Button>
		{/if}
		{#if locked}<p class="ml-auto text-2xs text-muted-foreground tabular-nums sm:hidden">애셋 0개</p>{/if}
		{#snippet end()}
			<!-- 도구 줄이 한 줄인 좁은 창에서는 잠긴 까닭을 적을 자리가 먼저다 -->
			{#if catalog}<p class="text-2xs text-muted-foreground tabular-nums md:max-[1200px]:hidden {locked ? 'max-sm:hidden' : ''}">애셋 {visible.length === assets.length ? assets.length : visible.length + ' / ' + assets.length}개</p>{/if}
			{#if assets.length}<Button variant="ghost" bind:ref={help} onclick={() => view('?guide=1')}>쓰는 법</Button>{/if}
			<Button variant="outline" bind:ref={upload} disabled={!writable} onclick={() => view('?upload=1')}>파일 올리기</Button>
			<Button bind:ref={add} disabled={!writable} onclick={() => view('?new=1')}>참고에서 가져오기</Button>
		{/snippet}
	</Toolbar>
{/if}
<div class="flex-1 space-y-4 p-page">
	{#if failure}<LoadFailure inline={!!catalog} message={failure} retry={reload} />{/if}
	{#if disconnected}<p role="status">연결이 끊겼습니다. 다시 연결되면 목록을 갱신합니다. <Button variant="outline" onclick={connect}>다시 연결</Button></p>{/if}
	{#if !catalog}
		{#if !failure}<p role="status">애셋을 불러오는 중입니다.</p>{/if}
	{:else}
		{#if adding}
			{#if !catalog.writable}<p class="text-muted-foreground">읽기 전용</p>{/if}
			<div bind:this={panel} tabindex="-1" class="scroll-mt-[calc(var(--spacing-bar)+var(--spacing-page))] outline-none">
				{#if uploading}
					<UploadAsset {api} {writable} close={() => view('')} saved={(id) => view(`?item=${id}`, true)} />
				{:else}
					<ExtractAsset {api} {library} {writable} sources={catalog.sources.filter(({ id }) => id === from || !catalog?.uploaded.has(id))} {from} query={search}
						close={() => view('')} saved={(id) => view(`?item=${id}`, true)} />
				{/if}
			</div>
		{:else}
			{#if learning}
				<div bind:this={panel} tabindex="-1" class="scroll-mt-[calc(var(--spacing-bar)+var(--spacing-page))] space-y-5 outline-none">
					{#if example !== null}
						{@const opened = examples?.assets.find(({ id }) => id === example)}
						{#if examples && opened}
							{#key example}<ExampleDetail {api} asset={opened} {examples} {writable} mine={catalog}
								close={() => view(back)} open={own} refresh={reload} />{/key}
						{:else if examplesFailure}
							<LoadFailure message={examplesFailure} retry={loadExamples} />
						{:else}
							<p role="status">{examples ? '이 예제를 찾을 수 없습니다.' : '예제를 불러오는 중입니다.'} {#if examples}<Button variant="outline" onclick={() => view(back)}>목록 보기</Button>{/if}</p>
						{/if}
					{:else}
						{#if assets.length}
							<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
								<h2 class="text-base font-semibold">애셋 쓰는 법</h2>
								<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={() => view('')}>닫기</Button>
							</div>
						{:else}
							<div>
								<p class="text-base font-semibold">아직 애셋이 없습니다.</p>
								<p class="break-keep text-pretty text-muted-foreground">참고에서 필요한 부분을 가져오거나 그림 파일을 올리면 여기에 모입니다.</p>
							</div>
						{/if}
						<AssetGuide {examples} failure={examplesFailure} retry={loadExamples} {library} {decks}
							open={(id) => view(`?${query.has('guide') ? 'guide=1&' : ''}example=${id}`)} />
					{/if}
				</div>
			{:else}
				<div style:--covered={toolbar + 'px'} class={['asset-columns grid items-start gap-5', selected && 'lg:grid-cols-[minmax(0,1fr)_minmax(20rem,36%)]']}>
					<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4 outline-none" tabindex="-1" bind:this={grid}>
						{#each visible as asset (asset.id)}
							{@const used = users.get(asset.id)}
							{@const pressed = chosen.has(asset.id)}
							<article class={['asset-card group relative min-w-0 border bg-background', pressed && 'outline-2 outline-primary',
								selected?.id === asset.id ? 'border-selected' : 'border-border hover:border-foreground']}>
								{#key asset.detail}<AssetPicture {asset} />{/key}
								<div class="space-y-1 p-3">
									<p class="text-muted-foreground">{asset.detail ? kinds[asset.detail.kind] : '애셋'} · {asset.collected.at.slice(0, 10)}</p>
									<button type="button" data-asset={asset.id} aria-pressed={selected?.id === asset.id}
										class="cursor-pointer text-left text-sm font-semibold outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring"
										onclick={() => view(`?item=${asset.id}`)}>{asset.title}</button>
									{#if titles.get(asset.from) !== asset.title}<p class="text-muted-foreground">{titles.get(asset.from)}</p>{/if}
									{#if used}<p class="text-muted-foreground" data-asset-users>{used}에서 사용</p>{/if}
								</div>
								{#if writable && (!used || pressed)}
									<PickButton label="「{asset.title}」 고르기" {pressed} picking={picked.length > 0} onclick={() => pressed ? drop(asset.id) : pick([asset])} />
								{/if}
							</article>
						{:else}
							<p role="status">조건에 맞는 애셋이 없습니다.</p>
						{/each}
					</div>
					{#if selected}
						<div tabindex="-1" class="asset-detail min-w-0 outline-none lg:sticky" bind:this={panel}>
							{#key selected.id}<AssetDetail {requests} asset={selected} {catalog} {decks} {themes} {deckTitles} {library} {writable} {blocked}
								close={() => view('')} {api} {leave} />{/key}
						</div>
					{:else if query.has('item')}
						<p role="status">이 애셋을 찾을 수 없습니다. <Button variant="outline" onclick={() => view('')}>목록 보기</Button></p>
					{/if}
				</div>
			{/if}
		{/if}
	{/if}
</div>
{#if picked.length && !adding && !learning}
	<PickBar label="고른 애셋" count={picked.length} unit="개" clear={() => void clear()} all={writable && rest.length ? () => pick(rest) : undefined}>
		<Button variant="destructive" disabled={!writable} onclick={removeChosen}>삭제</Button>
	</PickBar>
{/if}
</div>

<style>
	/* 붙어 있는 줄 아래의 자리. 도구 줄은 48rem 부터 붙는다 */
	.asset-columns { --top: calc(var(--spacing-bar) + var(--spacing-page)); }
	@media (width >= 48rem) {
		.asset-columns { --top: calc(var(--spacing-bar) + var(--covered) + var(--spacing-page)); }
	}
	.asset-card, .asset-detail { scroll-margin-block: var(--top) var(--spacing-page); }
	@media (width >= 64rem) {
		:global(body:has(.asset-detail) [data-sonner-toaster][data-x-position]) { right: calc(36% + 1rem); }
		.asset-detail { --tallest: calc(100dvh - var(--top) - var(--spacing-page)); top: var(--top); }
	}
</style>
