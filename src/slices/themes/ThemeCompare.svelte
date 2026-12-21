<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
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
	import type { ThemeReasons } from './theme.values.ts';
	import ThemeStage from './ThemeStage.svelte';
	import ThemeReview from './ThemeReview.svelte';
	import Reinterpretation from './Reinterpretation.svelte';

	let { prefix, query, move, sources, sets }: {
		prefix: string; query: string; move: (search: `?${string}`) => Promise<void>;
		sources: Snippet<[ThemeMeta]>; sets: { id: string; name: string }[];
	} = $props();

	type Stops = { stops: number; generation: string; input: string; canvas: { w: number; h: number } };
	type Catalog = { themes: ThemeMeta[]; reasons: ThemeReasons };
	const names = ['표지', '두 단', '큰 숫자', '막대 차트', '선 차트', '도형 1', '도형 2', '도형 3'];
	const statuses = { candidate: '후보', adopted: '채택', retired: '은퇴' };
	const params = $derived(new SvelteURLSearchParams(query));
	const deck = $derived(params.get('deck') || '');
	const base = $derived(prefix + (deck ? '/decks/' + encodeURIComponent(deck) : '/themes/specimen'));
	const pair = $derived(params.get('view') === 'pair');
	const large = $derived(params.get('large') === '1');
	let catalog = $state.raw<Catalog>();
	let decks = $state.raw<{ id: string; title: string }[]>([]);
	let info = $state.raw<Stops>();
	let problem = $state('');
	let failure = $state('');
	let retry = $state(0);
	let width = $state(0);
	let copied = $state('');
	let opener = '';
	const themes = $derived(['paper-register', 'night-field'].flatMap((id) =>
		catalog?.themes.filter((theme) => theme.id === id) ?? []));
	const selected = $derived(themes.find((t) => t.id === params.get('theme')) ?? themes[0]);
	const group = $derived(sets.find((set) => set.id === selected?.set));
	const total = $derived(info?.stops ?? 0);
	const ratio = $derived(info ? info.canvas.w + '/' + info.canvas.h : '16/9');
	const stop = $derived(Math.max(0, Math.min(total - 1, Math.floor(Number(params.get('stop') ?? (deck ? 0 : 3))) || 0)));
	const count = $derived(Math.min(total, pair ? 1 : width < 560 ? 2 : width < 800 ? 3 : width < 1000 ? 4 : 5));
	const start = $derived(Math.min(total - count, Math.floor(stop / count) * count));
	const visible = $derived(Array.from({ length: count }, (_, i) => start + i));
	const caption = (i: number) => (i + 1) + (deck ? '번' : ' ' + (names[i] ?? ''));
	const url = (theme: ThemeMeta, path: string) => base + '/' + path + '?' + new SvelteURLSearchParams({
		theme: theme.id, generation: info?.generation ?? '', comparison: info?.input ?? ''
	});

	async function read(path: string, signal: AbortSignal) {
		const response = await fetch(path, { signal });
		if (!response.ok) throw new Error();
		return response.json();
	}
	onMount(() => {
		const abort = new AbortController();
		Promise.all([read('/api' + prefix + '/themes', abort.signal), read(prefix + '/decks.json', abort.signal)])
			.then(([data, list]) => { catalog = data; decks = list.decks; })
			.catch(() => { if (!abort.signal.aborted) problem = '테마와 덱을 읽지 못했습니다.'; });
		return () => abort.abort();
	});

	$effect(() => {
		const abort = new AbortController();
		info = undefined;
		failure = '';
		void retry;
		read(base + '/stops', abort.signal).then((value) => {
			if (!abort.signal.aborted) info = value;
		}).catch(() => { if (!abort.signal.aborted) failure = '정지 자리를 읽지 못했습니다.'; });
		return () => abort.abort();
	});

	function update(patch: Record<string, string | null>) {
		const next = new SvelteURLSearchParams(query);
		for (const [key, value] of Object.entries(patch)) {
			if (value) next.set(key, value);
			else next.delete(key);
		}
		return move(`?${next}`);
	}
	function jump(index: number) {
		if (index >= 0 && index < total) void update({ stop: String(index) });
	}
	async function show(theme: ThemeMeta, index: number, id: string) {
		opener = id;
		await update({ theme: theme.id, stop: String(index), large: '1' });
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
			|| document.querySelector('[role="dialog"]:not([data-state="closed"])')
			|| (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable=true],[data-slot=sidebar]'))) return;
		if (event.key === 'Escape' && large) { event.preventDefault(); void close(); }
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			jump(stop + (event.key === 'ArrowRight' ? 1 : -1));
		}
	}
	async function copy(theme: ThemeMeta) {
		try {
			await navigator.clipboard.writeText('theme:' + theme.id);
			copied = theme.name + ' 참조를 복사했습니다.';
		} catch { copied = '복사하지 못했습니다.'; }
	}
</script>

<svelte:window onkeydown={keyboard} />

{#snippet paging()}
	<div class="flex items-center gap-1" role="group" aria-label="정지 자리">
		<!-- design-lint: arrow-only — 이전 정지 자리 -->
		<Button variant="outline" size="icon" aria-label="이전 정지 자리" disabled={stop <= 0} onclick={() => jump(stop - 1)}><Left /></Button>
		<select aria-label="정지 자리 선택" class="h-control rounded-md border border-input bg-background px-2 tabular-nums"
			value={stop} onchange={(e) => jump(Number(e.currentTarget.value))}>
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
				class="flex items-center gap-2 py-1 pr-1 text-base font-semibold hover:underline aria-pressed:text-selected"
				onclick={() => update({ theme: theme.id })}>
				{#if theme === selected}<Check class="size-4" />{:else}<Circle class="size-4 text-muted-foreground" />{/if}
				{theme.name}
			</button>
			<span class="text-2xs text-muted-foreground">{statuses[theme.status]}</span>
			{@render copyButton(theme)}
			<Button variant="outline" class="ml-auto" data-expand={theme.id} id={'expand-' + theme.id}
				aria-label={theme.name + ' 크게 보기'} onclick={() => show(theme, stop, 'expand-' + theme.id)}>
				<Expand />크게 보기
			</Button>
		</div>
		<div class="grid gap-2" style:grid-template-columns={'repeat(' + count + ', minmax(0, 1fr))'} data-slides>
			{#each visible as index (index)}
				{@const id = 'slide-' + theme.id + '-' + index}
				<button type="button" {id} class="slide relative bg-canvas ring-1 ring-stage-line" data-stop={index}
					aria-label={theme.name + ' ' + caption(index) + ' 크게 보기'} style:aspect-ratio={ratio}
					aria-current={index === stop && theme === selected ? 'true' : undefined}
					onclick={() => show(theme, index, id)}>
					{#key url(theme, 'thumbnails/' + index)}
						<img class="absolute inset-0 size-full" loading="lazy" src={url(theme, 'thumbnails/' + index)} alt=""
							onerror={(e) => e.currentTarget.setAttribute('hidden', '')} />
						<span class="hidden text-muted-foreground">그리지 못했습니다.</span>
					{/key}
				</button>
			{/each}
		</div>
		<div class="mt-2">{@render sources(theme)}</div>
	</section>
{/snippet}

<div class="min-w-0 space-y-4 p-page break-keep wrap-anywhere md:p-6 [&_button]:transition-none" data-comparison>
	<div class="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
		<div class="flex min-w-0 flex-wrap items-center gap-3">
			{#if large}
				<div class="flex items-center gap-1" role="group" aria-label="테마 선택">
					{#each themes as theme (theme.id)}
						<Button variant={selected === theme ? 'default' : 'outline'} aria-pressed={selected === theme}
							data-choose={theme.id} onclick={() => update({ theme: theme.id })}>{theme.name}</Button>
					{/each}
					{#if selected}{@render copyButton(selected)}{/if}
				</div>
			{:else}
				<label class="flex min-w-0 items-center gap-2 font-medium">덱
					<select class="h-control min-w-0 rounded-md border border-input bg-background px-2 font-normal" aria-label="비교할 덱"
						value={deck} onchange={(e) => update({ deck: e.currentTarget.value, stop: '0' })}>
						<option value="">테마 견본 덱</option>
						{#each decks as choice (choice.id)}<option value={choice.id}>{choice.title}</option>{/each}
					</select>
				</label>
				{#if group}<span class="hidden text-muted-foreground xl:inline">묶음 · {group.name}</span>{/if}
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-3">
			{@render paging()}
			{#if large}
				<Button variant="outline" id="close-stage" onclick={close}><X />크게 보기 닫기</Button>
			{:else}
				<div role="group" aria-label="견주기 방식" class="flex gap-1">
					<Button variant={!pair ? 'default' : 'outline'} aria-pressed={!pair} onclick={() => update({ view: 'grid' })}><Grid />격자</Button>
					<Button variant={pair ? 'default' : 'outline'} aria-pressed={pair} onclick={() => update({ view: 'pair' })}><Columns />나란히</Button>
				</div>
			{/if}
		</div>
	</div>
	<div bind:clientWidth={width} class="min-w-0">
		{#if problem || failure}
			<p role="alert">{problem || failure} {#if failure}<Button variant="outline" onclick={() => retry++}>다시 읽기</Button>{/if}</p>
		{:else if !info || !catalog}
			<p role="status">테마를 준비하고 있습니다.</p>
		{:else if !total || !selected}
			<p>견줄 테마나 정지 자리가 없습니다.</p>
		{:else}
			<div class="comparison grid min-w-0 items-start gap-4" class:pair class:large>
				{#if large}
					<div class="min-w-0 space-y-3" data-enlarged>
						{#key url(selected, 'capture')}
							<ThemeStage src={url(selected, 'capture')} name={selected.name} {stop} {ratio} />
						{/key}
						{@render sources(selected)}
					</div>
					<Reinterpretation theme={selected} />
				{:else}
					<div data-board class="min-w-0 space-y-3">
						{#if !pair}
							<div class="grid gap-2" style:grid-template-columns={'repeat(' + count + ', minmax(0, 1fr))'}>
								{#each visible as index (index)}
									<Button variant={index === stop ? 'secondary' : 'ghost'} class="aria-pressed:text-selected"
										aria-pressed={index === stop} onclick={() => jump(index)}>{caption(index)}</Button>
								{/each}
							</div>
						{/if}
						<div class={['grid gap-4', pair && width >= 640 ? 'grid-cols-2' : 'grid-cols-1']}>
							{#each themes as theme (theme.id)}{@render row(theme)}{/each}
						</div>
					</div>
				{/if}
				{#each themes as theme (theme.id)}
					<div class="reviews min-w-0" hidden={theme !== selected}>
						<ThemeReview {theme} reasons={catalog.reasons} />
					</div>
				{/each}
			</div>
		{/if}
	</div>
	<span role="status" class="text-muted-foreground">{copied}</span>
</div>

<style>
	[data-comparison] { container-type: inline-size; }
	button, select { cursor: pointer; }
	:is(button, select):focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	.slide:hover, .slide[aria-current] { outline: 2px solid var(--selected); outline-offset: 2px; }
	.slide:focus-visible { outline: 3px solid var(--ring); outline-offset: 2px; }
	.slide :global(img[hidden] + span) { display: block; }
	.comparison { grid-template-columns: minmax(0, 1fr); }
	.large.pair :global([data-table]) { order: 1; }
	@container (min-width: 56rem) {
		.large { grid-template-columns: minmax(0, 1.7fr) minmax(22rem, 1fr); }
		.large:not(.pair) :global([data-table]) { max-height: calc(35cqw + 3.5rem); overflow-y: auto; }
		.large:not(.pair) .reviews { grid-column: 1 / -1; }
		.large.pair { grid-template-columns: minmax(0, 1fr) minmax(20rem, 27%); }
		.large.pair .reviews { grid-area: 1 / 2; }
		.large.pair :global([data-table]) { grid-column: 1 / -1; }
	}
</style>
