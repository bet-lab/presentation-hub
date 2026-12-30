<!-- 타일을 비교하는 동안 묶음과 격자를 유지하고 선택한 항목만 오른쪽에서 읽는다. -->
<script lang="ts">
	import { onMount, tick, untrack, type Snippet, type ComponentProps } from 'svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import type Library from './Library.svelte';
	import { librarySession } from './library.svelte.ts';
	import { draftState, keepDrafts } from './drafts.client.ts';
	import { clearUnsaved, countUnsaved, warnUnsaved } from './unsaved.svelte.ts';
	import { watchLibrary } from './library-events.client.ts';
	import { panelEscape } from './keyboard.client.ts';
	import { builtGeneration } from './screen.wire.ts';
	import { tiles, marking, verdict, type Tile } from './browser.client.ts';
	import { pictured } from './pictures.client.ts';
	import { countOpinions, emptyText, find, kinds, matches, readFilters, shownKinds } from './filters.client.ts';
	import Grouping from './Grouping.svelte';
	import { errands } from './grouping.svelte.ts';
	import LibraryUsage from './LibraryUsage.svelte';
	import LibraryDetail from './LibraryDetail.svelte';
	import LibraryTile from './LibraryTile.svelte';
	import BlankList from './BlankList.svelte';
	import Filters from './Filters.svelte';
	import Judgment from './Judgment.svelte';
	import SaveNotice from './SaveNotice.svelte';
	import Steps from './Steps.svelte';
	import RemovedDrafts from './RemovedDrafts.svelte';
	import RemoveMenu from './RemoveMenu.svelte';
	import { attachList, present } from './removal.svelte.ts';
	import { uploadedSources } from './removal.wire.ts';

	let { query: search, move, generation, pending, readers, api, eventsUrl, refresh, requests, add, GroupView, Row }: Omit<ComponentProps<typeof Library>, 'Requests' | 'workspace'> & {
		requests: Snippet<[{ item: string; piece?: string } | { set: string }, boolean | null, import('./pictures.client.ts').RequestStill | undefined]>;
		/** 새 참고를 부탁하는 단추. 목록을 읽는 동안에는 묶음 대신 null을, 읽지 못했으면 빈 목록을 준다. */
		add: Snippet<[NonNullable<typeof data>['sets'] | null, string | undefined]>;
	} = $props();
	const session = untrack(() => librarySession(api, readers));
	const data = $derived(session.catalog && present(api, session.catalog));
	const query = $derived(new SvelteURLSearchParams(search));
	const filters = $derived(readFilters(query));
	const group = $derived(data?.sets.find((set) => set.id === query.get('set')));
	const tags = $derived([...new Set(data?.items.flatMap((item) => item.tags))]);
	/** 올린 애셋의 원본은 주소로 열거나 묶음에 넣은 자리에서만 보인다. 애셋을 지우는 동안에도 거르도록 모두 든 목록으로 가린다. */
	const uploaded = $derived(uploadedSources(session.catalog?.items ?? []));
	const listed = $derived(data?.items.filter(({ id }) => group || id === query.get('item') || !uploaded.has(id)) ?? []);
	const available = $derived(tiles(listed, group));
	const candidates = $derived(available.filter(({ item }) => item.id === query.get('item')));
	const selected = $derived(candidates.find((tile) => tile.member === Number(query.get('member'))) ?? candidates[0]);
	/** 보던 항목은 판정을 저장해 필터에서 벗어나도 넘길 때까지 목록에 남는다. 그래야 다음 항목으로 이어진다. */
	let held = $state<string>();
	$effect.pre(() => {
		if (!selected) held = undefined;
		else if (matches(selected.item, filters)) held = selected.key;
		else if (untrack(() => held) !== selected.key) held = undefined;
	});
	const visible = $derived(available.flatMap((entry): Tile[] => {
		if (!matches(entry.item, filters)) return entry.key === held ? [entry] : [];
		// 묶음에서 정한 조각은 검색해도 바꾸지 않는다.
		const found = entry.piece ? undefined : find(entry.item, filters.search)?.page;
		return [found ? { ...entry, piece: 'page-' + found, found } : entry];
	}));
	const shown = $derived(visible.filter(({ item }) => pictured(item)));
	const blank = $derived(visible.filter(({ item }) => !pictured(item)));
	/** 앞뒤로 넘기는 줄. 연 항목이 있는 쪽을 따른다. */
	const row = $derived(selected && !pictured(selected.item) ? blank : shown);
	const selectedIndex = $derived(row.findIndex((entry) => entry.key === selected?.key));
	const selectedId = $derived(selected?.item.id);
	// 묶음의 조각에서 항목 전체를 고르면 같은 위치를 유지하되 기본 조각을 다시 고르지 않는다.
	const piece = $derived(query.has('piece') ? query.get('piece') || undefined : selected?.piece);
	let focused = $state<string>();
	/** 도구 줄의 높이. 옆에 붙는 상세가 그 아래에 선다 */
	let toolbar = $state(0);
	let grid: HTMLDivElement | undefined = $state();
	let list: HTMLDivElement | undefined = $state();
	/** 그림 없는 참고를 펼쳤는지. */
	let unfolded = $state(false);
	let panel: HTMLElement | undefined = $state();
	let content: HTMLElement | undefined = $state();
	/** 상세 아래에 붙은 판정 칸의 높이. 이유를 고르면 늘어난다. */
	let judging = $state(0);
	let linkedItem = untrack(() => query.get('item'));
	let copied = $state('');
	let returnKey: string | undefined;
	/** 참고를 넣을 묶음. 항목을 넘기거나 상세를 닫아도 이어서 쓴다. */
	let into = $state<string>();
	let revision = $state(0);
	let disconnected = $state(false);
	const requestBlocked = $derived(!!session.error || disconnected || session.held);
	let latestBuild = $state<string>();
	const source = $derived({ id: generation?.id ?? null, scenes: generation?.scenes ?? [], prefix: eventsUrl.slice(0, eventsUrl.lastIndexOf('/')), revision });
	const focusKey = $derived(shown.find((entry) => entry.key === focused)?.key ??
		shown.find((entry) => entry.key === selected?.key)?.key ?? shown[0]?.key);

	// 접힌 줄의 참고를 연 동안에는 그 줄이 보여야 한다. 상세를 닫은 뒤에도 그 제목으로 돌아간다.
	$effect.pre(() => { if (selected && !pictured(selected.item)) unfolded = true; });

	$effect(() => {
		const id = selectedId;
		untrack(() => session.open(id));
		if (id) clearUnsaved(id);
	});

	keepDrafts(session);
	let left = false;

	/** 보고 있는 항목의 실패는 판정 칸이 알린다. */
	function settled(item: Tile['item']) {
		if (left || selectedId === item.id) return;
		warnUnsaved(item, session.items.get(item.id), openUnsaved);
	}

	/** 그 사이 다른 묶음으로 옮겼으면 그 참고가 없을 수 있다. 그때는 전체에서 연다. */
	function openUnsaved(id: string) {
		const here = available.some(({ item }) => item.id === id);
		void update({ item: id, piece: null, sheet: null, member: null, ...(here ? {} : { set: null }) });
	}

	// 다른 곳에서 지운 항목은 더 이상 선택하지 않는다. 초안 자체는 복사하거나 버릴 때까지 남긴다.
	$effect(() => {
		const id = query.get('item');
		if (id && data && !data.items.some((item) => item.id === id) && session.items.get(id)?.draft) {
			untrack(() => void update({ item: null, piece: null, sheet: null, member: null }));
		}
	});

	// 알림은 이 화면 밖에 뜬다. 되돌리기와 실패 알림은 오래 남으므로 판정 칸의 단추를 가리지 않게 그 높이를 알려 준다.
	$effect(() => {
		document.body.style.setProperty('--library-judging', judging + 'px');
		return () => { document.body.style.removeProperty('--library-judging'); };
	});

	// 보던 묶음에서 뺀 참고는 상세까지 닫힌다. 그 안에 있던 초점을 목록으로 돌려준다. 파일까지 지워진 참고는 남은 초안이 초점을 받는다.
	$effect.pre(() => {
		if (selected || !data?.items.some(({ id }) => id === query.get('item'))) return;
		if (panel?.contains(document.activeElement)) untrack(() => void close());
	});

	// 주소로 연 상세는 목록이 온 뒤에야 자리가 생긴다. 이미 복원된 위치와 입력 초점은 유지한다.
	$effect(() => {
		if (!linkedItem || !panel) return;
		const linked = selectedId === linkedItem;
		linkedItem = null;
		if (linked && matchMedia('(width < 64rem)').matches && window.scrollY === 0 && document.activeElement === document.body) {
			panel.scrollIntoView({ block: 'start' });
		}
	});

	// 첫 인사와 요약이 어느 쪽부터 와도 한 번만 비교한다. 빌드가 끝나기 전에는 빈 세대로 여기지 않는다.
	$effect(() => {
		if (!latestBuild || pending) return;
		if (latestBuild !== generation?.id) void refresh();
		latestBuild = undefined;
	});

	onMount(() => {
		let greeted = false;
		const stop = watchLibrary(eventsUrl, {
			initial: session.refresh(),
			reload: () => void session.refresh(),
			disconnected: (value) => { disconnected = value; },
			build(raw) {
				const latest = builtGeneration(raw);
				if (!latest) return false;
				latestBuild = latest;
				if (greeted && latest === generation?.id) revision++;
				greeted = true;
				return true;
			}
		});
		const detach = attachList(api, session.reread);
		return () => {
			left = true;
			for (const id of session.items.keys()) clearUnsaved(id);
			detach();
			stop();
			session.stop();
		};
	});

	/** 한 동작에서 연관된 선택값도 함께 지운다. */
	function update(values: Record<string, string | null>) {
		const next = new SvelteURLSearchParams(search);
		if ('item' in values || 'piece' in values || 'set' in values) next.delete('request');
		for (const [name, value] of Object.entries(values)) {
			if (value || (name === 'piece' && value === '')) next.set(name, value);
			else next.delete(name);
		}
		const text = next.toString();
		return move(text ? `?${text}` : '');
	}

	/** 목록에 적을 판정과 저장하지 않은 초안의 상태. */
	function judged(item: Tile['item']) {
		const editor = session.items.get(item.id);
		return {
			mark: marking(editor?.base?.value ?? item, editor?.draft ?? null, editor?.remote?.value),
			unsaved: editor ? draftState(editor) : undefined
		};
	}

	/** 크기 변경은 크게 보기를 닫지 않는다. */
	function filter(name: string, value: string | null) {
		return update(name === 'dense' ? { dense: value } : { [name]: value, item: null, piece: null, sheet: null, member: null });
	}

	/** 목록을 다시 그려도 같은 항목의 같은 자리에 돌아간다. */
	function tile(key?: string) {
		return Array.from(list?.querySelectorAll<HTMLButtonElement>('button[data-entry]') ?? [])
			.find((button) => (button.dataset.key ?? button.dataset.entry) === key);
	}

	/** 좁은 화면에서는 한 열에 이어지는 상세로 초점을 보낸다. 넓은 화면에서는 상세가 열려 줄이 다시 짜여도 고른 타일이 보이게 한다. */
	async function open(entry: Tile, fromGrid = false) {
		if (fromGrid) returnKey = entry.key;
		focused = entry.key;
		await update({ item: entry.item.id, piece: entry.piece ?? null, sheet: null, member: entry.member?.toString() ?? null });
		await tick();
		if (matchMedia('(width < 64rem)').matches) {
			if (fromGrid) panel?.focus({ preventScroll: true });
			panel?.scrollIntoView({ block: 'start' });
		} else tile(entry.key)?.scrollIntoView({ block: 'nearest' });
		if (content) content.scrollTop = 0;
	}

	/** 다음 항목을 여러 번 보더라도 처음 연 타일이 우선이다. */
	async function close() {
		const key = returnKey ?? selected?.key;
		returnKey = undefined;
		await update({ item: null, piece: null, sheet: null, member: null });
		await tick();
		(tile(key) ?? tile(focusKey) ?? document.getElementById('library-search'))?.focus();
	}

	/** 지우는 참고의 다음이나 앞 참고로 먼저 넘어간다. 더 볼 것이 없으면 상세를 닫는다. */
	async function leaveItem(id: string, menu: HTMLElement) {
		const other = (entry: Tile) => entry.item.id !== id;
		const next = row.slice(selectedIndex + 1).find(other) ?? row.slice(0, Math.max(selectedIndex, 0)).findLast(other);
		await (next ? open(next) : close());
		(next ? menu : document.getElementById('library-search'))?.focus();
	}

	/** 보던 묶음을 지우면 전체 목록으로 돌아간다. */
	async function leaveSet(id: string) {
		if (group?.id === id) await filter('set', null);
		await tick();
		(tile(focusKey) ?? document.getElementById('library-search'))?.focus();
	}

	/** 실제 열 수를 읽어 타일 격자를 하나의 탭 위치로 쓴다. */
	function navigate(event: KeyboardEvent, index: number) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
		const columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
		const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
		const step = steps[event.key];
		if (!step) return;
		event.preventDefault();
		tile(shown[index + step]?.key)?.focus();
	}

	/** 상위 대화창, 입력과 한글 조합이 먼저 키를 받는다. */
	function escape(event: KeyboardEvent) {
		if (!selected || !panelEscape(event)) return;
		event.preventDefault();
		void close();
	}

	/** 복사 권한이 없으면 같은 참조 글을 직접 선택할 수 있게 남긴다. */
	async function copy(target: { item: string; piece?: string } | { set: string }) {
		const value = readers.format(target);
		if (!value) { copied = '주소를 확인해 주세요.'; return; }
		try {
			await navigator.clipboard.writeText(value);
			copied = '주소를 복사했습니다.';
		} catch {
			copied = value;
		}
	}
</script>

<!-- 묶음 저장은 차례대로 보내므로 창을 닫으면 아직 보내지 않은 것이 사라진다. -->
<svelte:window onkeydown={escape} onbeforeunload={(event) => { if (errands(api).length) event.preventDefault(); }} />

{#snippet statements()}
	{#if data?.statements.length}
		<section aria-labelledby="library-statements" class="space-y-2">
			<h2 id="library-statements" class="text-sm font-semibold">취향 메모</h2>
			<div class="divide-y divide-border border border-border">
				{#each data.statements as item (item.id)}
					{@const editor = session.statements.get(item.id)}
					{#if editor && (!group || !item.scope || item.scope === group.id)}
						{@const draft = editor.draft}
						<Row item={editor.base?.value ?? item} {draft} editable={editor.editable}
							locked={!!editor.remote || !!editor.readError} change={(patch) => editor.change(patch)}
							save={() => editor.submit()}>
							<SaveNotice {editor} valid={!draft || !('text' in draft) || !!draft.text.trim()}
								describe={(value) => value.text + ' · ' + ({ open: '확인 전', confirmed: '확인됨', rejected: '거절됨' })[value.state]} />
						</Row>
					{/if}
				{/each}
			</div>
		</section>
	{/if}
{/snippet}

<div class="min-w-0 wrap-anywhere break-keep [&_button]:transition-none" data-library>
<Filters {filters} {tags} kinds={shownKinds(data?.items ?? [], filters)} counts={countOpinions(available.map(({ item }) => item), filters)} status={pending ? '컴포넌트를 준비하고 있습니다.' : ''} change={filter}
	reset={() => update({ q: null, tab: null, tag: null, mark: null, favorites: null, item: null, piece: null, sheet: null, member: null })}
	bind:height={toolbar}>{@render add(data?.sets ?? (session.error ? [] : null), group?.id)}</Filters>
<div class="space-y-4 p-page">
	{#if session.error && data}
		<LoadFailure inline message={session.error} detail={session.detail} retry={() => session.refresh()} />
	{/if}
	{#if disconnected}
		<p role="alert">변경 알림이 끊겼습니다. 저장하지 않은 내용을 둔 채 다시 연결하고 있습니다.</p>
	{/if}
	{#if session.catalog}<RemovedDrafts {session} data={session.catalog} />{/if}
	{#if !pending && !generation}
		<LoadFailure inline message="슬라이드 정보를 불러오지 못했습니다." retry={refresh} />
	{/if}
	{#if data}
		<div style:--covered={toolbar + 'px'} class={['library-columns grid items-start gap-4', selected && 'lg:grid-cols-[minmax(0,1fr)_minmax(22rem,36%)]']}>
			<div bind:this={list} class="min-w-0 space-y-4">
				{#if data.sets.length}
					<GroupView groups={data.sets} {group} toggle={(id) => filter('set', group?.id === id ? null : id)} copy={(set) => copy({ set })}>
						{#if group}<RemoveMenu {api} catalog={data} target={{ set: group.id }} kind="묶음" name={group.name} leave={() => leaveSet(group.id)} />{/if}
					</GroupView>
				{/if}
				{#if group}
					{#if !query.has('item')}{@render requests({ set: group.id }, requestBlocked ? null : data.writable, undefined)}{/if}
					<LibraryUsage {data} target={{ set: group.id }} />
				{/if}
				{#if shown.length}
					<div bind:this={grid} aria-label="참고 목록" role="group" class={['library-grid grid gap-3', filters.dense && 'dense']}>
						{#each shown as entry, index (entry.key)}
							{@const item = entry.item}
							<button type="button" data-entry={item.id} data-key={entry.member ? entry.key : undefined} tabindex={entry.key === focusKey ? 0 : -1}
								aria-pressed={selected?.key === entry.key} onfocus={() => focused = entry.key}
								onkeydown={(event) => navigate(event, index)} onclick={() => open(entry, true)}
								class="flex min-w-0 flex-col overflow-hidden border border-border bg-card text-left *:pointer-events-none hover:bg-muted aria-pressed:border-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
								<!-- 누르고 있는 사이에 누른 요소가 바뀌면 브라우저가 클릭을 버린다. 그래서 누르는 대상은 단추 하나로 둔다. -->
								<LibraryTile {item} piece={entry.piece} note={entry.note} found={entry.found} {source} {...judged(item)} />
							</button>
						{/each}
					</div>
				{:else if !blank.length}
					<p class="border border-border p-6 text-muted-foreground" role="status">{group && !group.members.length
						? '이 묶음에는 아직 참고가 없습니다. 참고를 열어 「묶음」에서 넣으세요.' : emptyText(listed, filters)}</p>
				{/if}
				{#if blank.length}
					<BlankList entries={blank} selected={selected?.key} bind:open={unfolded} alone={!shown.length}
						state={({ item }) => { const { mark, unsaved } = judged(item); return verdict(mark, unsaved); }} choose={(entry) => open(entry, true)} />
				{/if}
				{#if !selected}{@render statements()}{/if}
			</div>
			{#if selected}
				{@const item = selected.item}
				{@const editor = session.items.get(item.id)}
				<aside bind:this={panel} tabindex="-1" aria-labelledby="library-detail-title"
					class="library-detail min-w-0 border border-border bg-background lg:sticky lg:flex lg:flex-col">
					<div class="flex items-start justify-between gap-2 border-b border-border p-3">
						<div class="min-w-0 space-y-0.5" aria-live="polite">
							<p class="text-muted-foreground">{[kinds[item.kind], ...item.tags].join(' · ')}</p>
							<h2 id="library-detail-title" class="text-base font-semibold">{item.title}</h2>
						</div>
						<div class="flex shrink-0">
							<RemoveMenu {api} catalog={data} target={{ item: item.id }} kind={item.kind === 'asset' ? '애셋' : '참고'} name={item.title} {editor}
								leave={(menu) => leaveItem(item.id, menu)} forget={(target) => 'item' in target ? session.forget(target.item) : undefined} />
							<Button variant="ghost" size="icon" class="[@media(hover:none)]:size-11" aria-label="닫기" onclick={close}><XIcon /></Button>
						</div>
					</div>
					<div bind:this={content} class="library-detail-content space-y-3 p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
						{#if selected.note}<p>{selected.note}</p>{/if}
						{#key item.id}
							<LibraryDetail {requests} {requestBlocked} writable={data.writable} {item} {piece} {source} {api} canvasVersion={data.canvasVersions?.[item.id] ?? session.revision} {copy}
								sheetNumber={query.get('sheet')} initialCapture={query.has('request') ? query.get('capture') : null} choose={(value, page) => update({ piece: value || (selected?.piece ? '' : null), sheet: page?.toString() ?? null })} />
						{/key}
						<Grouping {item} {piece} sets={data.sets} writable={data.writable} {api} reload={session.reread} bind:into />
						<LibraryUsage {data} target={{ item: item.id }} />
						{@render statements()}
					</div>
					<div bind:offsetHeight={judging} class="library-detail-judgment border-t border-border bg-muted">
						{#if editor}
							{#key editor}<Judgment {item} {editor} reasons={data.reasons} {settled} />{/key}
						{/if}
						<Steps index={selectedIndex} count={row.length} note={countUnsaved(session.items.values()) + (data.writable ? '' : ' · 읽기 전용')} go={(index) => open(row[index])} />
					</div>
				</aside>
			{/if}
		</div>
	{:else if session.error}
		<LoadFailure message={session.error} detail={session.detail} retry={() => session.refresh()} />
	{:else}
		<p role="status" class="text-muted-foreground">참고 목록을 불러오는 중입니다. 쓰기 권한을 확인할 때까지 읽기 전용입니다.</p>
		<div class="library-grid grid gap-3" aria-hidden="true">
			{#each [1, 2, 3, 4] as slot (slot)}<div class="aspect-video bg-canvas"></div>{/each}
		</div>
	{/if}
</div>
</div>
{#if copied}
	<!-- 상세의 아래에는 판정 칸이 붙어 있다. 좁은 화면에서는 위에, 넓은 화면에서는 격자 쪽에 띄운다. -->
	<div class={['fixed z-60 flex max-w-[calc(100%-2rem)] items-center gap-2 border border-border bg-popover px-3 py-2 wrap-anywhere',
		selected ? 'top-14 right-4 lg:top-auto lg:right-[calc(36%+1rem)] lg:bottom-4' : 'right-4 bottom-4']}>
		<p role="status" class="select-all">{copied}</p>
		<Button variant="ghost" size="sm" onclick={() => copied = ''}>닫기</Button>
	</div>
{/if}

<style>
	.library-grid {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 10.5rem), 1fr));
	}

	/* 붙어 있는 줄 아래의 자리. 도구 줄은 48rem 부터 붙는다 */
	.library-columns { --top: calc(var(--spacing-bar) + var(--spacing-field)); }
	@media (width >= 48rem) {
		.library-columns { --top: calc(var(--spacing-bar) + var(--covered) + var(--spacing-page)); }
	}
	.library-detail { scroll-margin-top: var(--top); }
	.library-columns :global([data-entry]) { scroll-margin-block: var(--top) var(--spacing-page); }
	/* 좁은 화면의 판정 칸은 상세가 보이는 동안 창 아래에 붙는다. 낮은 창에서는 본문을 가리므로 붙이지 않는다 */
	@media (width < 64rem) and (height >= 32rem) {
		.library-detail-judgment { position: sticky; bottom: 0; z-index: 10; }
		.library-detail-content :global(:is(a, button, select, summary, input, textarea)) { scroll-margin-bottom: 12rem; }
		:global(body:has(.library-detail) [data-sonner-toaster][data-y-position]) { bottom: calc(var(--library-judging) + 1rem); }
	}
	@media (width >= 64rem) {
		:global(body:has(.library-detail) [data-sonner-toaster][data-x-position]) { right: calc(36% + 1rem); }
		/* 내용이 짧아도 같은 높이로 두어, 항목을 넘기고 판정해도 아래에 붙은 단추가 움직이지 않는다 */
		.library-detail { top: var(--top); height: calc(100dvh - var(--top) - var(--spacing-page)); }
	}

	.library-grid.dense {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr));
	}
</style>
