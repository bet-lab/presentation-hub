<script lang="ts" generics="Book extends Directory">
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import Grid from '@lucide/svelte/icons/grid-2x2';
	import Columns from '@lucide/svelte/icons/columns-2';
	import Circle from '@lucide/svelte/icons/circle';
	import Check from '@lucide/svelte/icons/circle-check';
	import Copy from '@lucide/svelte/icons/copy';
	import Expand from '@lucide/svelte/icons/maximize-2';
	import Left from '@lucide/svelte/icons/chevron-left';
	import Right from '@lucide/svelte/icons/chevron-right';
	import X from '@lucide/svelte/icons/x';
	import type { ThemeMeta } from './theme.wire.ts';
	import { DeckId } from './theme.values.ts';
	import { built, readDecks, type Positions } from './comparison.wire.ts';
	import { comparison, loadStops, problems, readJson, statuses } from './comparison.client.ts';
	import { comparisonSession, type Directory, type PageProps } from './comparison.svelte.ts';
	import ThemeSlide from './ThemeSlide.svelte';
	import ThemeStage from './ThemeStage.svelte';
	import ThemeReview from './ThemeReview.svelte';
	import Reinterpretation from './Reinterpretation.svelte';

	let {
		eventsUrl, move, query, generation, pending, refresh, openEditor, keepDrafts, openEvents, watchPicture, format, readDirectory, requests, Sources
	}: PageProps<Book> = $props();
	const prefix = $derived(eventsUrl.slice(0, eventsUrl.lastIndexOf('/')));
	const session = untrack(() => comparisonSession('/api' + prefix + '/themes', openEditor));
	untrack(() => keepDrafts)(session);
	const catalog = $derived(session.catalog);
	const names = ['표지', '두 단', '큰 숫자', '막대 차트', '선 차트', '도형 1', '도형 2', '도형 3'];
	const params = $derived(new SvelteURLSearchParams(query));
	const deck = $derived(DeckId.parse(params.get('deck') ?? '')?.text ?? '');
	const base = $derived(prefix + (deck ? '/decks/' + encodeURIComponent(deck) : '/themes/specimen'));
	const pair = $derived(params.get('view') === 'pair');
	const large = $derived(params.get('large') === '1');
	let directory = $state.raw<Book | null>(null);
	let decks = $state.raw<{ id: string; title: string }[]>([]);
	let info = $state.raw<Positions>();
	let previous = '';
	let failure = $state('');
	let deckError = $state(false);
	let sourceError = $state(false);
	let revision = $state(0);
	let reload = $state(0);
	let checkPending = false;
	let width = $state(0);
	let copied = $state('');
	let opener = '';
	let latest = $state<string>();
	let modal = $state(false);
	const source = $derived({ id: generation?.id ?? null, scenes: generation?.scenes ?? [], prefix, revision });
	const themes = $derived(catalog?.themes.toReversed() ?? []);
	let automatic = $state.raw<{ set: string | null; id: string }>();
	const selection = $derived(comparison(themes, params, automatic?.set === params.get('set') ? automatic.id : undefined));
	const { selected, other, choices, rows } = $derived(selection);
	const selectedId = $derived(selected?.id);
	const editor = $derived(selectedId ? session.editor(selectedId) : undefined);
	const sets = $derived([...new Set(themes.flatMap((t) => t.set ? [t.set] : []))]);
	const used = $derived(catalog?.decks.filter((item) => item.theme === selectedId) ?? []);
	const total = $derived(info?.stops ?? 0);
	const ratio = $derived(info ? info.canvas.w + '/' + info.canvas.h : '16/9');
	const stop = $derived(Math.max(0, Math.min(total - 1, Math.floor(Number(params.get('stop'))) || 0)));
	const count = $derived(Math.min(total, pair ? 1 : width < 560 ? 2 : width < 800 ? 3 : width < 1000 ? 4 : 5));
	const start = $derived(count ? Math.min(total - count, Math.floor(stop / count) * count) : 0);
	const visible = $derived(Array.from({ length: count }, (_, i) => start + i));
	const caption = (i: number) => (i + 1) + (deck ? '번' : ' ' + (names[i] ?? ''));
	const url = (theme: ThemeMeta, path: string) => base + '/' + path + '?' + new SvelteURLSearchParams({
		theme: theme.id, generation: info?.generation ?? '', comparison: info?.input ?? ''
	});
	const errors = $derived(problems(generation?.themeErrors, catalog?.issues));
	const errorFor = (id: string) => errors.filter((error) => error.theme === id).map((error) => error.message).join(' ');

	$effect(() => {
		if (!selectedId) return;
		const set = params.get('set');
		if (params.get('theme')) automatic = undefined;
		else if (automatic?.id !== selectedId || automatic.set !== set) automatic = { set, id: selectedId };
		if (selection.replaceTheme) void update({ theme: selection.replaceTheme });
	});

	$effect(() => {
		const id = selectedId;
		if (id) untrack(() => session.open(id));
	});

	$effect(() => {
		if (!latest || pending) return;
		if (latest !== generation?.id) void refresh();
		latest = undefined;
	});

	onMount(() => {
		let events: ReturnType<typeof openEvents>;
		let retry: ReturnType<typeof setTimeout> | undefined;
		// 첫 조회 뒤로 놓친 알림이 있을 수 있으면 연결이 열릴 때 다시 읽는다.
		let missed = false;
		// 구독할 때의 인사는 지금 상태일 뿐 바뀌었다는 뜻이 아니다. 첫 조회 뒤에 빠진 알림은 구독한 때의 판으로 가린다.
		const greeted = (event: Event) => event instanceof MessageEvent && event.lastEventId.startsWith('greeting:');
		const metadata = () => { revision++; void session.refresh(); };
		const redraw = () => { metadata(); reload++; };
		function connect() {
			events = openEvents(eventsUrl);
			events.addEventListener('library', metadata);
			events.addEventListener('decks', (event) => { if (!greeted(event)) redraw(); });
			events.addEventListener('subscribed', async (event) => {
				if (event instanceof MessageEvent && await session.missed(event.lastEventId)) redraw();
			});
			events.addEventListener('open', () => {
				if (missed) redraw();
				missed = true;
			});
			events.addEventListener('error', () => {
				missed = true;
				// 잠깐 끊긴 연결은 EventSource가 잇는다. 502처럼 끝난 연결만 새로 연다.
				if (events.readyState !== EventSource.CLOSED) return;
				events.close();
				retry = setTimeout(connect, 3000);
			});
			events.addEventListener('build', (event) => {
				const id = event instanceof MessageEvent && built(event.data);
				if (!id) return;
				latest = id;
				if (!greeted(event) || id !== generation?.id) redraw();
			});
		}
		void session.refresh();
		connect();
		return () => { clearTimeout(retry); events.close(); session.stop(); };
	});

	$effect(() => {
		const abort = new AbortController();
		void revision;
		readJson('/api' + prefix + '/library', abort.signal).then(readDirectory).then((book) => {
			if (abort.signal.aborted) return;
			directory = book;
			sourceError = !book;
		}).catch(() => { if (!abort.signal.aborted) sourceError = true; });
		readJson(prefix + '/decks.json', abort.signal).then(readDecks).then((list) => {
			if (abort.signal.aborted) return;
			decks = list;
			deckError = false;
		}).catch(() => { if (!abort.signal.aborted) deckError = true; });
		return () => abort.abort();
	});

	// 409도 그림 오류로 도착한다. 입력 판이 그대로라면 실패한 칸만 수동으로 다시 그린다.
	function check() {
		if (!checkPending) { checkPending = true; reload++; }
	}

	$effect(() => {
		const abort = new AbortController();
		void reload;
		if (previous !== base) {
			previous = base;
			info = undefined;
			failure = '';
		}
		loadStops(base + '/stops', abort.signal).then((value) => {
			if (abort.signal.aborted) return;
			info = value.info;
			failure = value.failure;
		}).catch(() => {
			if (!abort.signal.aborted) failure = info
				? '정지 자리를 다시 읽지 못했습니다. 마지막으로 확인한 덱을 표시합니다.' : '정지 자리를 읽지 못했습니다.';
		}).finally(() => { if (!abort.signal.aborted) checkPending = false; });
		return () => abort.abort();
	});

	function update(patch: Record<string, string | null>) {
		const next = new SvelteURLSearchParams(query);
		if ('theme' in patch && patch.theme !== params.get('theme')) next.delete('request');
		for (const [key, value] of Object.entries(patch)) {
			if (value) next.set(key, value);
			else next.delete(key);
		}
		return move(`?${next}`);
	}
	function choose(id: string, patch: Record<string, string | null> = {}) {
		return update({ theme: id, other: id === other?.id ? selected?.id : params.get('other'), ...patch });
	}
	function jump(index: number) {
		if (index >= 0 && index < total) void update({ stop: String(index) });
	}
	async function show(theme: ThemeMeta, index: number, id: string) {
		opener = id;
		await choose(theme.id, { stop: String(index), large: '1' });
		await tick();
		document.getElementById('close-stage')?.focus({ preventScroll: true });
		window.scrollTo(0, 0);
	}
	async function close() {
		await update({ large: null });
		await tick();
		(document.getElementById(opener) ?? document.getElementById('expand-' + selected?.id))?.focus();
	}
	function keyboard(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
			|| modal || document.querySelector('[role="dialog"]:not([data-state="closed"]),[role="menu"]')
			|| (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable=true],[data-slot=sidebar]'))) return;
		if (event.key === 'Escape' && large) { event.preventDefault(); void close(); }
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			jump(stop + (event.key === 'ArrowRight' ? 1 : -1));
		}
	}
	async function copy(theme: ThemeMeta) {
		const text = format({ theme: theme.id });
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			copied = theme.name + ' 참조를 복사했습니다.';
		} catch { copied = '복사하지 못했습니다.'; }
	}
</script>

<svelte:window onkeydown={keyboard} />

{#snippet sources(theme: ThemeMeta)}
	<Sources {theme} {source} {directory} {format} onopen={(value) => modal = value} />
{/snippet}

{#snippet paging()}
	<div class="flex items-center gap-1" role="group" aria-label="정지 자리">
		<!-- design-lint: arrow-only — 이전 정지 자리 -->
		<Button variant="outline" size="icon" aria-label="이전 정지 자리" disabled={stop <= 0} onclick={() => jump(stop - 1)}><Left /></Button>
		<select aria-label="정지 자리 선택" class="h-control min-w-0 rounded-md border border-input bg-background px-2 tabular-nums"
			disabled={!total} value={stop} onchange={(e) => jump(Number(e.currentTarget.value))}>
			{#if !total}<option value={0}>자리 없음</option>{/if}
			{#each Array.from({ length: total }, (_, i) => i) as i (i)}<option value={i}>{caption(i)} / {total}</option>{/each}
		</select>
		<!-- design-lint: arrow-only — 다음 정지 자리 -->
		<Button variant="outline" size="icon" aria-label="다음 정지 자리" disabled={stop >= total - 1} onclick={() => jump(stop + 1)}><Right /></Button>
	</div>
{/snippet}

{#snippet copyButton(theme: ThemeMeta)}
	<Button variant="ghost" size="icon" aria-label={theme.name + ' 참조 복사'} title={'theme:' + theme.id} onclick={() => copy(theme)}><Copy /></Button>
{/snippet}

{#snippet row(theme: ThemeMeta)}
	<section class="min-w-0" data-theme-row={theme.id} aria-label={theme.name}>
		<div class="mb-2 flex flex-wrap items-center gap-1">
			<button type="button" aria-pressed={theme === selected} data-choose={theme.id}
				class="flex min-w-0 max-w-full items-center gap-2 py-1 pr-1 text-left text-base font-semibold hover:underline aria-pressed:text-selected"
				onclick={() => choose(theme.id)}>
				{#if theme === selected}<Check class="size-4" />{:else}<Circle class="size-4 text-muted-foreground" />{/if}
				{theme.name}
			</button>
			<span class="text-2xs text-muted-foreground">{statuses[theme.status]}</span>
			{@render copyButton(theme)}
			<Button variant="outline" class="ml-auto" data-expand={theme.id} id={'expand-' + theme.id} disabled={!total}
				aria-label={theme.name + ' 크게 보기'} onclick={() => show(theme, stop, 'expand-' + theme.id)}>
				<Expand />크게 보기
			</Button>
		</div>
		{#if errorFor(theme.id)}
			<p data-theme-error={theme.id} class="py-2">{errorFor(theme.id)}</p>
		{:else if total}
			<div class="grid gap-2" style:grid-template-columns={'repeat(' + count + ', minmax(0, 1fr))'} data-slides>
				{#each visible as index (index)}
					{@const id = 'slide-' + theme.id + '-' + index}
					{@const src = url(theme, 'thumbnails/' + index)}
					{#key src}
						<ThemeSlide {id} {src} {ratio} {index} {check} {watchPicture} name={theme.name + ' ' + caption(index)}
							current={index === stop && theme === selected} show={() => show(theme, index, id)} />
					{/key}
				{/each}
			</div>
		{/if}
		<div class="mt-2">{@render sources(theme)}</div>
	</section>
{/snippet}

{#snippet selector()}
	<label>테마
		<select aria-label="테마 선택" value={selectedId} onchange={(e) => choose(e.currentTarget.value)}>
			{#each choices as theme (theme.id)}<option value={theme.id}>{theme.name}</option>{/each}
		</select>
	</label>
{/snippet}

<div class="min-w-0 space-y-4 p-page break-keep wrap-anywhere md:p-6 [&_button]:transition-none" data-comparison>
	<div class="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
		<div class="flex min-w-0 max-w-full flex-wrap items-center gap-3">
			{#if large}
				<div class="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label="테마 선택">
					{#each rows as theme (theme.id)}
						<Button variant={selected === theme ? 'default' : 'outline'} aria-pressed={selected === theme}
							class="h-auto min-h-control max-w-full whitespace-normal" data-choose={theme.id} onclick={() => choose(theme.id)}>{theme.name}</Button>
					{/each}
					{#if selected}{@render copyButton(selected)}{/if}
				</div>
				{#if choices.length > rows.length}{@render selector()}{/if}
			{:else}
				<label>덱
					<select aria-label="비교할 덱" value={deck} onchange={(e) => update({ deck: e.currentTarget.value, stop: '0' })}>
						<option value="">테마 견본 덱</option>
						{#if deck && !decks.some((d) => d.id === deck)}<option value={deck}>{deck}</option>{/if}
						{#each decks as choice (choice.id)}<option value={choice.id}>{choice.title || choice.id}</option>{/each}
					</select>
				</label>
				<label>묶음
					<select aria-label="묶음" value={params.get('set') ?? ''} onchange={(e) => update({ set: e.currentTarget.value, theme: null, other: null })}>
						<option value="">전체</option>
						{#each sets as id (id)}
							{@const name = directory?.sets.find((set) => set.id === id)?.name ?? id}
							<!-- Chrome은 있던 option의 글자만 바뀌면 칸 폭을 다시 재지 않는다. 이름이 도착하면 option을 새로 만든다. -->
							{#key name}<option value={id}>{name}</option>{/key}
						{/each}
					</select>
				</label>
				{@render selector()}
				{#if pair && other}
					<label>상대
						<select aria-label="상대 테마" value={other.id} onchange={(e) => update({ other: e.currentTarget.value })}>
							{#each choices.filter((theme) => theme !== selected) as theme (theme.id)}
								<option value={theme.id}>{theme.name}</option>
							{/each}
						</select>
					</label>
				{/if}
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-3">
			{@render paging()}
			{#if large}
				<Button variant="outline" id="close-stage" onclick={close}><X />크게 보기 닫기</Button>
			{:else}
				<div role="group" aria-label="견주기 방식" class="flex gap-1">
					<Button variant={!pair ? 'default' : 'outline'} aria-pressed={!pair} onclick={() => update({ view: 'grid', theme: selectedId })}><Grid />격자</Button>
					<Button variant={pair ? 'default' : 'outline'} aria-pressed={pair} onclick={() => update({ view: 'pair', theme: selectedId, other: other?.id ?? null })}><Columns />나란히</Button>
				</div>
			{/if}
		</div>
	</div>
	{#if session.problem || sourceError || deckError || failure}
		<p role="alert">{session.problem} {failure} {sourceError ? '출처를 읽지 못했습니다.' : ''} {deckError ? '덱 목록을 읽지 못했습니다.' : ''}
			<Button variant="outline" onclick={() => { revision++; reload++; void session.refresh(); }}>다시 읽기</Button>
		</p>
	{/if}
	{#each errors.filter((entry) => !(large ? entry.theme === selectedId : rows.some((t) => t.id === entry.theme))) as error, i (i)}
		<p data-theme-error={error.theme}>{error.theme} {error.message}</p>
	{/each}
	{#if catalog && themes.every((theme) => theme.id === 'default')}
		<p>기본 테마만 있습니다. <a class="underline underline-offset-4" href="https://github.com/bet-lab/presentation-hub/blob/main/skills/absorbing-themes/SKILL.md">테마 흡수 방법</a></p>
	{/if}
	{#if info?.withoutType}<p class="text-muted-foreground" data-without-type>덱 전체 글자 설정은 빼고 견줍니다.</p>{/if}
	<div bind:clientWidth={width} class="min-w-0">
		{#if !catalog || (!info && !failure)}
			{#if !session.problem}<p role="status">테마를 준비하고 있습니다.</p>{/if}
		{:else if !selected}
			<p>견줄 테마가 없습니다.</p>
		{:else}
			<div class="comparison grid min-w-0 items-start gap-4" class:large>
				{#if large}
					<div class="min-w-0 space-y-3" data-enlarged>
						{#if errorFor(selected.id)}
							<p data-theme-error={selected.id}>{errorFor(selected.id)}</p>
						{:else if total}
							{#if modal}
								<div style:aspect-ratio={ratio} class="bg-canvas"></div>
							{:else}
								{#key url(selected, 'capture')}
									<ThemeStage src={url(selected, 'capture')} name={selected.name} {stop} {ratio} {check} />
								{/key}
							{/if}
						{/if}
						{@render sources(selected)}
					</div>
					{#key selected.id}<Reinterpretation theme={selected} />{/key}
				{:else}
					<div data-board class="min-w-0 space-y-3">
						{#if !pair && total}
							<div class="grid gap-2" style:grid-template-columns={'repeat(' + count + ', minmax(0, 1fr))'}>
								{#each visible as index (index)}
									<Button variant={index === stop ? 'secondary' : 'ghost'} class="min-w-0 px-1 aria-pressed:text-selected"
										aria-pressed={index === stop} onclick={() => jump(index)}>{caption(index)}</Button>
								{/each}
							</div>
						{/if}
						<div class={['grid gap-4', pair && width >= 640 && rows.length > 1 ? 'grid-cols-2' : 'grid-cols-1']}>
							{#each rows as theme (theme.id)}{@render row(theme)}{/each}
						</div>
					</div>
				{/if}
				<div class="reviews min-w-0">
					{#key selected.id}
						<ThemeReview theme={selected} reasons={catalog.reasons} {editor} writable={session.writable(selected.id) && !errorFor(selected.id)} />
					{/key}
					{#if !params.has('request') || params.get('theme') === selected.id}
						<div class="mt-3">{@render requests({ theme: selected.id }, catalog.writable && !session.problem)}</div>
					{:else}
						<p role="alert">요청의 테마를 찾을 수 없습니다.</p>
					{/if}
					<p class="mt-2 text-xs text-muted-foreground" data-usage>쓰는 덱 · {used.map((link) => decks.find((d) => d.id === link.id)?.title || link.id).join(', ') || '없음'}</p>
				</div>
			</div>
		{/if}
	</div>
	<span role="status" class="text-muted-foreground">{copied}</span>
</div>

<style>
	[data-comparison] { container-type: inline-size; }
	button, select { cursor: pointer; }
	label { display: flex; align-items: center; gap: 0.5rem; min-width: 0; max-width: 100%; font-weight: 500; }
	label select {
		min-width: 0; max-width: min(12rem, 68cqw); height: var(--spacing-control); padding-inline: 0.5rem;
		border: 1px solid var(--input); border-radius: var(--radius-md); background: var(--background); font-weight: 400;
	}
	:is(button, select):focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	.comparison { grid-template-columns: minmax(0, 1fr); }
	@container (min-width: 56rem) {
		.large { grid-template-columns: minmax(0, 1.7fr) minmax(22rem, 1fr); }
		.large :global([data-table]) { max-height: calc(35cqw + 3.5rem); overflow-y: auto; }
		.large .reviews { grid-column: 1 / -1; }
	}
</style>
