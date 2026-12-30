<script lang="ts">
	import { goto, snapshot } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick, untrack } from 'svelte';
	import { MediaQuery, SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Skeleton } from '$hub-ui/ui/skeleton/index.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { canCreateRequest, createRequestClient, type KeepDrafts, type RequestRow, type RequestState } from './request.client.ts';
	import { filters, OUTSIDE, listSearch, replyChanged, requestDay, requestView, statusNames, type ReplyDraft } from './list.client.ts';
	import { placeName, positionNotice } from './place.client.ts';
	import { unseen } from './replies.svelte.ts';
	import AskAgent from './AskAgent.svelte';
	import { openRequests } from './ask.client.ts';
	import RequestListDetail, { provideCopyable } from './RequestListDetail.svelte';
	import { isWithdrawn, settle, withdraw } from './withdrawal.svelte.ts';

	let { workspace, generation, query, move, keepDrafts }: {
		workspace: string | null;
		/** 대상의 그림을 읽을 세대. 아직 모르면 null이다 */
		generation: { id: string | null } | null;
		query: string;
		move: (search: '' | `?${string}`) => Promise<void>;
		keepDrafts: KeepDrafts;
	} = $props();

	const compact = new MediaQuery('(width < 661px)');
	const narrow = new MediaQuery('(max-width: 720px)');
	let initial = true;
	let listing = $state.raw<RequestState>();
	const requests = $derived((listing?.requests ?? []).filter((row) => !isWithdrawn(row)));
	let search = $state<HTMLInputElement | null>(null);
	/** 도구 줄의 높이. 옆에 붙는 상세가 그 아래에 선다 */
	let toolbar = $state(0);
	let composing = false;
	let side = $state<HTMLElement>();
	// 줄이나 거르개를 바꾸면 상세가 사라지므로 쓰던 답은 목록이 파일별로 갖는다.
	const drafts = new SvelteMap<string, ReplyDraft>();
	// 같은 조건에서 읽은 답은 제자리에 둔다. 상세만 여닫을 때는 조건이 바뀌지 않는다.
	const scope = $derived(JSON.stringify([workspace, listing?.viewer?.id, listSearch(query)]));
	let previous = '';
	const fresh = new SvelteSet<string>();
	const news = $derived(new Set(unseen(requests).map(({ file }) => file)));
	$effect.pre(() => {
		if (previous !== scope) fresh.clear();
		previous = scope;
		for (const file of news) fresh.add(file);
	});
	const view = $derived(requestView(requests, query, fresh, { viewer: listing?.viewer, unread: news }));
	// 처음부터 범위 밖인 직접 링크만 별도로 연다. 보던 행이 상태 변경으로 빠지면 기존처럼 닫는다.
	let matched = $state<string>();
	$effect.pre(() => {
		if (view.selected || !view.outside) matched = view.selected?.file;
	});
	const outside = $derived(view.outside?.file === matched ? undefined : view.outside);
	const groups: [string, RequestRow[]][] = $derived(outside ? [[OUTSIDE, [outside]], ...view.groups] : view.groups);
	const selected = $derived(view.selected ?? outside);
	const accountHint = $derived(listing && !listing.loading && !listing.error && !listing.viewer ? 'request-account' : undefined);
	const hint = $derived(view.legacyMatch ? 'request-legacy' : accountHint);
	// 연결이 끊겨도 선택 중인 문구는 남긴다. 확인된 목록이 달라질 때만 복사 대상을 바꾼다.
	const open = $derived(listing?.refused ? [] : openRequests(requests, workspace));
	const copyDisabled = $derived(!!listing?.error || !!listing?.disconnected);
	provideCopyable({ includes: (row) => open.includes(row), get disabled() { return copyDisabled; } });
	const pictures = $derived({ generation: generation?.id ?? null, revision: listing?.revision ?? 0 });
	const shown = $derived(listing && !listing.loading && !listing.error ? listing : undefined);
	const canCreate = $derived(canCreateRequest(shown));
	// 작업 공간을 바꾸면 먼저 이전 연결을 닫고, 새 구독의 빈 상태부터 그린다.
	const base = resolve('/').slice(0, -1);
	const client = $derived(createRequestClient({ workspace, base, inbox: true, publish: (next) => {
		listing = next;
		if (!next.loading && !next.error) settle(next.workspace, next.requests);
	} }));
	$effect(() => {
		const current = client;
		initial = true;
		untrack(() => current.start());
		return () => {
			current.dispose();
			drafts.clear();
			fresh.clear();
		};
	});
	untrack(() => keepDrafts)({
		// 커밋과 겹쳐 실패한 조회도 잠긴 것으로 온다. 풀려도 알림이 없으므로 풀릴 때까지 확인한다.
		get held() { return listing?.held === true; },
		get drafting() { return [...drafts.values()].some(replyChanged); },
		refresh: () => client.refresh()
	});

	function entry(file: string) {
		return document.querySelector<HTMLButtonElement>(`[data-request-file="${CSS.escape(file)}"]`);
	}

	// 대상으로 갔다가 돌아와도 같은 접속자의 같은 목록에서 읽던 줄은 제자리에 둔다.
	let restore = $state<{ file: string; scroll: number; scope: string; fresh: string[] } | null>(null);
	snapshot({
		capture: () => selected ? { file: selected.file, scroll: window.scrollY, scope, fresh: [...fresh] } : null,
		restore: (saved) => { restore = saved; }
	});
	$effect(() => {
		if (!listing || listing.loading) return;
		// 직접 연 요청은 좁은 화면에서 줄 아래에 펼쳐진다. 뒤로 가기와 이후 갱신에서는 읽던 자리를 지킨다.
		if (initial) {
			initial = false;
			if (!restore && narrow.current && selected) entry(selected.file)?.scrollIntoView();
		}
		if (!restore) return;
		const saved = restore;
		restore = null;
		if (selected?.file !== saved.file) return;
		if (saved.scope === scope) for (const file of saved.fresh) fresh.add(file);
		void tick().then(() => {
			if (selected?.file !== saved.file) return;
			window.scrollTo(0, saved.scroll);
			entry(saved.file)?.focus({ preventScroll: true });
		});
	});

	async function close() {
		const file = selected?.file;
		await move(listSearch(query));
		await tick();
		if (file) entry(file)?.focus();
	}

	/** 거두는 동안 다른 화면으로 떠났을 수 있어, 알림에서 이 요청을 열 때는 주소로 간다. */
	function remove(row: RequestRow) {
		// 상세를 닫지 않으면 거둔 요청의 번호가 주소와 방문 기록에 남는다. Safari는 누른 단추가 아니라 그 바깥에 초점을 두므로 초점은 여기서 옮긴다.
		if (selected?.file === row.file) void close().then(() => {
			if (search && document.activeElement?.contains(search)) search.focus({ preventScroll: true });
		});
		const page = base + (row.workspace === null ? '' : '/w/' + encodeURIComponent(row.workspace)) + '/requests';
		void withdraw(row, {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- page includes the configured base and workspace.
			base, refresh: client.refresh, open: () => void goto(page + listSearch('', row))
		});
	}

	async function choose(row: RequestRow) {
		if (narrow.current && selected === row) return close();
		await move(listSearch(query, row));
		await tick();
		if (selected?.file !== row.file) return;
		if (narrow.current) entry(row.file)?.focus({ preventScroll: true });
		else {
			side?.scrollTo(0, 0);
			side?.querySelector<HTMLElement>('[data-detail-heading]')?.focus();
		}
	}

	function edit(event: Event) {
		if (composing || !(event.target instanceof HTMLInputElement) || event.target.value === view.q) return;
		void move(listSearch(query, undefined, { q: event.target.value }));
	}

	/** 조건을 함께 걷은 뒤 사라지는 초기화 단추에서 검색으로 초점을 옮긴다. */
	async function reset() {
		await move(listSearch(query, undefined, { q: '', status: 'active', requester: '', deckFilter: '' }));
		search?.focus();
	}

	/** 입력 칸과 고르기 판이 먼저 Esc를 처리한다. */
	function key(event: KeyboardEvent) {
		if (!selected || event.key !== 'Escape' || event.isComposing || composing || event.defaultPrevented) return;
		if (!(event.target instanceof Element) || !event.target.closest('[data-request-page]') || event.target.closest('input,select,form')) return;
		event.preventDefault();
		void close();
	}

	// 답이 와서 줄이 새 답으로 옮겨 갔으면 옮겨 간 줄에서, 필터에서 빠졌으면 본문에서 초점을 이어 간다.
	$effect.pre(() => {
		void view;
		const focused = document.activeElement;
		if (!focused?.closest('[data-request-row], [data-request-detail]')) return;
		const file = focused.getAttribute('data-request-file');
		void tick().then(() => {
			if (focused.isConnected || document.activeElement !== document.body) return;
			(file ? entry(file) ?? search : search)?.focus({ preventScroll: true });
		});
	});
</script>

<svelte:window onkeydown={key} />

{#key workspace}
<div class="min-w-0" data-request-page>
	{#snippet statuses()}
		<div class="flex flex-wrap gap-1 max-[661px]:w-full max-[661px]:justify-between max-[661px]:gap-0.5" role="group" aria-label="요청 상태" data-request-filters>
			{#each Object.entries(filters) as [status, label] (status)}
				<ToggleButton variant="ghost" pressed={view.filter === status} class="min-w-11 px-1 max-[661px]:text-2xs"
					onclick={() => move(listSearch(query, undefined, { status }))}>{label}
					<span class="min-w-[2ch] text-left font-normal text-muted-foreground tabular-nums max-[370px]:sr-only">{shown ? view.counts[status] : ''}</span></ToggleButton>
			{/each}
		</div>
	{/snippet}
	<Toolbar wrap bind:height={toolbar} data-request-header class="gap-x-1.5 [&>p]:basis-auto" endClass="max-[661px]:sr-only"
		status={!shown || shown.writable ? '' : shown.held ? '허브 밖에서 바뀐 파일을 확인하는 동안 읽기 전용입니다.' : canCreate ? '새 요청만 가능' : '읽기 전용'}>
		<SearchField bind:ref={search} id="request-search" label="요청 검색" placeholder="요청 검색" value={view.q}
			class="max-[661px]:max-w-none max-[661px]:flex-1"
			oninput={edit} oncompositionstart={() => { composing = true; }}
			oncompositionend={(event) => { composing = false; edit(event); }} />
		{#if !compact.current}{@render statuses()}{/if}
		<div class="flex items-center gap-1.5 max-[661px]:contents">
			<ToggleButton pressed={view.received} disabled={!listing?.viewer} aria-describedby={hint}
				data-request-received class="min-w-38 px-1.5 aria-pressed:font-semibold max-[370px]:min-w-34 max-[370px]:gap-0.5 max-[370px]:px-1 max-[370px]:text-2xs"
				onclick={() => move(listSearch(query, undefined, view.received ? { requester: '', status: 'active' } : { requester: 'me', status: 'done' }))}>
				{#if view.received}<span aria-hidden="true">✓</span>{/if}내가 받은 답
				{#if view.myUnread}<span class="rounded-full bg-primary px-1.5 text-2xs tabular-nums text-primary-foreground">새 답 {view.myUnread}</span>{/if}
			</ToggleButton>
			{#if compact.current}{@render statuses()}{/if}
			<div class="flex min-w-0 items-center gap-1.5 max-[661px]:w-full">
				<NativeSelect aria-label="요청자" aria-describedby={hint} value={view.requester} title={view.requesters.get(view.requester)}
					class={['w-28 max-[661px]:flex-2', view.requester && '[&_select]:bg-accent [&_select]:font-semibold']}
					onchange={(event) => move(listSearch(query, undefined, { requester: event.currentTarget.value }))}>
					{#each view.requesters as [value, name] (value)}
						<option {value} disabled={value === 'me' && !listing?.viewer}>{name}</option>
					{/each}
				</NativeSelect>
				<NativeSelect aria-label="덱" value={view.deckFilter} title={view.decks.get(view.deckFilter)}
					class={['w-32 max-[661px]:flex-3', view.deckFilter && '[&_select]:bg-accent [&_select]:font-semibold']}
					onchange={(event) => move(listSearch(query, undefined, { deckFilter: event.currentTarget.value }))}>
					{#each view.decks as [value, name] (value)}<option {value}>{name}</option>{/each}
				</NativeSelect>
				{#if view.filtered}<Button variant="ghost" class="min-w-11 px-1" onclick={reset}>초기화</Button>{/if}
			</div>
		</div>
		{#snippet end()}
			{#if shown}<p class="text-2xs text-muted-foreground tabular-nums" aria-label={'검색 결과 ' + view.count + '건'} role="status" data-request-count>{view.count}건</p>{/if}
		{/snippet}
	</Toolbar>
	<div class="space-y-4 p-page">
		{#if accountHint}<p class="text-xs text-muted-foreground" id={accountHint}>현재 접속에서는 내 계정을 확인할 수 없습니다.</p>{/if}
		{#if view.legacyMatch}
			<p class="text-xs break-keep text-muted-foreground" id="request-legacy">「나」에는 요청자 이름이 내 표시 이름과 같은 옛 요청도 포함됩니다. 동명이인의 요청일 수 있습니다.</p>
		{/if}
		{#if listing?.disconnected}
			<p class="rounded-md border bg-muted px-3 py-2 text-xs" role="status" data-request-offline>연결이 끊겼습니다. 다시 연결되면 요청을 갱신합니다.</p>
		{/if}
		{#if listing?.error && listing.requests.length}
			<LoadFailure inline message={listing.error} detail={listing.detail} retry={() => client.refresh()} />
		{/if}
		{#if !view.received && open.length && (open.length > 1 || selected !== open[0])}<AskAgent {workspace} {open} list disabled={copyDisabled} />{/if}
		{#if view.ambiguous}<p role="status">같은 번호의 요청이 여러 개입니다. 목록에서 선택하세요.</p>{/if}

	{#if !listing || listing.loading}
		<div class="space-y-2" role="status" aria-label="요청 불러오는 중">
			{#each [1, 2, 3, 4] as line (line)}<Skeleton class="h-12 w-full" />{/each}
		</div>
	{:else if listing.error && !listing.requests.length}
		<LoadFailure message={listing.error} detail={listing.detail} retry={() => client.refresh()} />
	{:else if !groups.length}
		{#if !listing.error}
			<!-- 덱의 빈 화면과 같은 모양이다 -->
			<div class="flex flex-col items-center gap-1.5 py-12 text-center" data-request-empty>
				{#if compact.current}<p class="text-2xs text-muted-foreground">결과 0건</p>{/if}
				<p class="text-sm font-semibold text-balance">
					{view.filtered ? '조건에 맞는 요청이 없습니다.'
						: listing.requests.length ? '남은 요청이 없습니다.' : '아직 요청이 없습니다.'}
				</p>
				{#if view.filtered}
					<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={reset}>필터 초기화</Button>
				{:else if !listing.requests.length}
					<p class="max-w-md text-balance break-keep text-muted-foreground">덱 편집 화면의 「요청」이나 컴포넌트, 참고, 애셋, 테마 화면에서 바라는 점을 남기면 여기에 모입니다.</p>
				{/if}
			</div>
		{/if}
	{:else}
		<div class="request-columns">
			<div class="min-w-0 space-y-2" data-request-list>
				{#each groups as [key, group], i (key)}
					{const heading = $derived(view.heading(key, group))}
					<section class="overflow-hidden rounded-md border bg-background" aria-labelledby={'request-group-' + i}>
						<h2 class="flex items-center gap-1 border-b bg-muted px-3 py-2 text-xs font-semibold break-words" id={'request-group-' + i}>
							<span class="min-w-0">{heading.title}</span>
							<span class="shrink-0 font-normal tabular-nums text-muted-foreground">{heading.count}</span>
							{#if i === 0}<span class="ml-auto hidden shrink-0 text-2xs font-normal tabular-nums text-muted-foreground max-[661px]:block" aria-hidden="true">결과 {view.count}건</span>{/if}
						</h2>
						<ul class="divide-y">
							{#each group as row (row.file)}
								{const request = $derived(row.request)}
								{const notice = $derived(positionNotice(row, 'summary'))}
								{const unread = $derived(news.has(row.file))}
								<li data-request-row={row.id ?? row.file}>
									<button type="button" class={['request-row', { chosen: selected === row }]}
										aria-expanded={narrow.current ? selected === row : undefined}
										aria-current={!narrow.current && selected === row ? 'true' : undefined}
										data-request-select={row.id ?? row.file} data-request-file={row.file} onclick={() => choose(row)}>
										<span class="min-w-0 break-words">
											<!-- 좁은 화면에서는 「새 참고를 추가해 주세요.」 같은 정해진 첫 문장이 한 줄을 다 쓴다 -->
											<span class={['line-clamp-2 sm:line-clamp-1', unread ? 'font-bold' : 'font-medium']}>{request?.text ?? row.file}</span>
											<span class="block text-xs text-muted-foreground">
												{#if !view.requester || key === OUTSIDE || row.requester?.source}<strong class="font-semibold text-foreground">{view.author(row)}</strong>{request || heading.mixed ? ' · ' : ''}{/if}
												{heading.mixed ? view.context(row) + (request ? ' · ' : '') : ''}{placeName(row)}
											</span>
											{#if request?.status === 'done' && request.reply}
												<span class={['mt-0.5 block truncate text-xs', !unread && 'text-muted-foreground']} data-request-preview><strong class="mr-1 font-semibold text-foreground">답변</strong>{request.reply.trim().split(/\r?\n/, 1)[0]}</span>
											{/if}
											{#if notice}<span class="mt-0.5 block text-xs text-muted-foreground">{notice}</span>
											{:else if row.issues[0]}<span class="mt-0.5 block text-xs font-medium">{row.issues[0].message}</span>{/if}
										</span>
										{#if request}
											<span class="grid justify-items-end gap-0.5 text-right text-xs">
												<span data-row-status={unread ? 'new' : request.status}
													class={['whitespace-nowrap rounded border px-1.5 py-0.5', unread ? 'border-primary bg-primary text-primary-foreground' : 'bg-background']}>{unread ? '새 답' : statusNames[request.status]}</span>
												<time class="whitespace-nowrap tabular-nums text-muted-foreground" datetime={request.at}>{requestDay(request.at).slice(5).replace('-', '.')}</time>
											</span>
										{/if}
									</button>
									{#if narrow.current && selected === row}
										<div class="border-t" data-request-inline>
											<RequestListDetail {row} author={view.author(row)} editor={view.editor(row)} context={view.context(row)} {client} {drafts} {pictures} {remove} {canCreate} writable={listing.writable} />
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</div>
			{#if !narrow.current}
				<aside class="side min-w-0 self-start rounded-md border bg-background" style:--covered={toolbar + 'px'} bind:this={side} aria-label="선택한 요청" data-request-side>
					{#if selected}
						{#key selected.file}
							<RequestListDetail row={selected} author={view.author(selected)} editor={view.editor(selected)} context={view.context(selected)} {client} {drafts} {pictures} {remove} {canCreate} writable={listing.writable} {close} />
						{/key}
					{:else}
						<p class="px-4 py-5 text-sm text-muted-foreground">요청을 선택하면 내용을 볼 수 있습니다.</p>
					{/if}
				</aside>
			{/if}
		</div>
	{/if}
	</div>
</div>
{/key}

<style>
	.request-columns { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); }
	.side {
		--top: calc(var(--spacing-bar) + var(--covered) + var(--spacing-page));
		position: sticky; top: var(--top); max-height: calc(100dvh - var(--top) - var(--spacing-page)); overflow: auto;
	}
	.request-row { display: grid; width: 100%; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.625rem; min-height: 3.25rem; padding: 0.375rem 0.75rem; text-align: left; }
	.request-row:hover { background: var(--accent); }
	.request-row.chosen { background: var(--muted); }
	.request-row:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
	@media (max-width: 720px) {
		.request-columns { grid-template-columns: minmax(0, 1fr); }
		.request-row { scroll-margin-top: var(--spacing-bar); }
	}
</style>
