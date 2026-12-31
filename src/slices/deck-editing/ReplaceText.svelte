<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { continuation, contextOf, findText, locate, outside, previewMarks, replacement, type Cursor, type ReplaceText, type TextHit } from './replace-text.client.ts';
	import { followersOf } from './take-follow.client.ts';
	import { sceneIn } from './take-view.client.ts';

	let { view, actions, query }: EditorPart & { query: string } = $props();
	let to = $state(''), notes = $state(false), source = $state(false), sensitive = $state(false);
	let cursor = $state.raw<Cursor>();
	let message = $state('');
	let applied = $state.raw<{
		deck: EditorPart['view']['deck']; count: number; total: number;
		remaining: ReplaceText['remaining']; finishedWith?: string;
	} | null>(null);
	let pending = $state.raw<AbortController | null>(null);
	let results: HTMLOListElement;
	let cancelButton = $state<HTMLButtonElement | null>(null);
	let singleButton = $state<HTMLButtonElement | null>(null);
	let allButton = $state<HTMLButtonElement | null>(null);
	const deck = $derived(view.deck), generation = $derived(view.generation);
	const follow = $derived(view.followDesigns !== false);
	const followers = $derived(follow ? Object.fromEntries(deck.segments.filter((row) => row.takes)
		.map((row) => [row.id, followersOf(row, sceneIn(generation))])) : {});
	const progress = $derived(applied?.deck === deck ? applied : null);
	const search = $derived({ remaining: applied?.remaining, kind: 'replaceText' as const, query, notes, source, sensitive, followers, to: '' });
	const hits = $derived(findText(deck, generation.sceneMetas, search));
	const excluded = $derived(!hits.length && query ? outside(deck, search) : '');
	const op = $derived({ ...search, to });
	const all = $derived(replacement(hits, op));
	const index = $derived(cursor ? locate(hits, cursor) : 0);
	const one = $derived(replacement(hits, { ...op, one: index }));
	type Review = { op: ReplaceText; plan: typeof all; results: TextHit[] };
	let review = $state.raw<Review | null>(null);
	const checking = $derived(review?.results === hits && review.op.to === to ? review : null);
	const touch = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11 max-sm:min-h-11 max-sm:min-w-11';
	const stale = '원문이 바뀌었습니다. 검색 결과를 다시 확인하세요.';
	onDestroy(() => pending?.abort());

	$effect(() => {
		void [query, notes, source, sensitive];
		cursor = undefined;
		message = '';
		applied = null;
		review = null;
		if (results) results.scrollTop = 0;
	});
	$effect(() => {
		void [hits, to];
		untrack(() => {
			if (review && !checking) {
				if (review.results !== hits) message = stale;
				review = null;
			}
			if (applied?.finishedWith !== undefined && applied.finishedWith !== to) {
				applied = null;
				cursor = undefined;
			}
		});
	});

	export function cancel() {
		if (pending) pending.abort();
		pending = null;
		if (!review) return false;
		const single = review.op.one !== undefined;
		review = null;
		void tick().then(() => (single ? singleButton : allButton)?.focus());
		return true;
	}

	function target({ id, cell }: Cursor) {
		return { segment: id, beat: cell.place?.kind === 'beat' ? cell.place.index + 1 : 0 };
	}

	function select(at: number) {
		if (!hits.length || pending || checking) return;
		const hit = hits[(at + hits.length) % hits.length];
		cursor = hit;
		actions.choose([hit.id], target(hit));
		void tick().then(() => results?.children[index]?.scrollIntoView({ block: 'nearest' }));
	}
	export function next() { select(index + 1); }

	function ask(single: boolean) {
		if (pending || !view.writable || !(single ? one : all).values) return;
		const change = { op: single ? { ...op, one: index } : op, plan: single ? one : all, results: hits };
		message = '';
		if (single && to && !one.shared && !previewMarks(deck, one).length) return void apply(change);
		review = change;
		void tick().then(() => {
			results.scrollTop = 0;
			cancelButton?.focus();
		});
	}

	async function apply(change: Review) {
		if (pending || !change.plan.values) return;
		const controller = new AbortController();
		pending = controller;
		const saved = await actions.saved(controller.signal, 'reread');
		if (controller.signal.aborted) return;
		pending = null;
		review = null;
		const now = actions.current();
		if (change.results !== hits || change.op.to !== to || now.deck !== deck || now.generation !== generation ||
			(now.followDesigns !== false) !== follow || !now.writable) {
			message = stale;
			return;
		}
		if (!saved) {
			message = '저장된 원문을 확인하지 못했습니다. 다시 시도하세요.';
			return;
		}
		const { remaining, next } = continuation(change.results, change.op, change.plan);
		const hit = change.op.one === undefined ? change.plan.positions[0] : change.results[change.op.one];
		// 주소가 바뀌기 전에 다시 이동하면 두 번째 요청이 빠질 수 있어 목적지를 한 번만 보낸다.
		if (actions.commit(change.op, target(next ?? hit))) {
			const count = change.plan.positions.length;
			applied = { deck: actions.current().deck, count, total: (applied?.total ?? 0) + count, remaining,
				finishedWith: next ? undefined : to };
			cursor = next;
			await tick();
			if (next) results?.children[index]?.scrollIntoView({ block: 'nearest' });
			singleButton?.focus({ preventScroll: true });
		}
	}
</script>

<div class="flex h-full min-h-72 flex-col text-xs">
	<div class="grid min-w-0 shrink-0 gap-2 border-b px-3 py-2">
		<label><span class="shrink-0">바꿀 말</span><Input autocomplete="off" bind:value={to} disabled={!!pending} class={touch} /></label>
		<div class="flex flex-wrap gap-x-3">
			<label><input type="checkbox" bind:checked={notes} />발표자 노트</label>
			<label><input type="checkbox" bind:checked={source} />출처</label>
			<label><input type="checkbox" bind:checked={sensitive} />대소문자 구분</label>
		</div>
		{#if checking}
			<p class="wrap-anywhere whitespace-pre-wrap">‘{query}’ → {to ? '‘' + to + '’' : '지우기'}</p>
			{#if checking.plan.positions.length !== checking.plan.values}
				<p>글 {checking.plan.values}개를 고쳐 화면 {checking.plan.positions.length}곳이 바뀝니다.</p>
			{/if}
		{:else}
			<div class="flex flex-wrap items-center gap-1">
				<Button bind:ref={singleButton} variant="outline" class={[touch, 'aria-disabled:opacity-50']} disabled={!!pending || !view.writable} aria-disabled={!one.values} onclick={() => ask(true)}>바꾸기</Button>
				<Button bind:ref={allButton} variant="outline" class={touch} disabled={!!pending || !view.writable || !all.values} onclick={() => ask(false)}>모두 바꾸기</Button>
				<div class="ml-auto flex gap-1">
					<Button variant="ghost" size="icon" class={[touch, 'touch-target']} aria-label="이전 일치" disabled={!hits.length} onclick={() => select(index - 1)}><ArrowUp /></Button>
					<Button variant="ghost" size="icon" class={[touch, 'touch-target']} aria-label="다음 일치" disabled={!hits.length} onclick={next}><ArrowDown /></Button>
				</div>
			</div>
			{#if hits.length}
				<p class="tabular-nums" role="status">
					{hits.length}곳 찾음{hits.length !== all.positions.length ? ' · ' + all.positions.length + '곳 바꿀 수 있음' : ''}
				</p>
			{:else if excluded}
				<p role="status">{excluded} 있습니다.</p>
			{:else if !progress}
				<p class="text-muted-foreground" role="status">{query ? '일치하는 문구가 없습니다.' : '찾을 말을 입력하세요.'}</p>
			{/if}
		{/if}
		{#if pending || message}<p role="status">{pending ? '원문을 확인하고 있습니다.' : message}</p>
		{:else if progress && !checking}
			<p role="status">
				{#if !all.values && progress.total > progress.count}{progress.total}곳을 모두 바꿨습니다.
				{:else}{progress.count}곳을 바꿨습니다.{/if}
			</p>
		{/if}
	</div>
	<ol class="min-h-0 flex-1 overflow-auto overscroll-contain" aria-label="문구 검색 결과" bind:this={results}>
		{#if checking}
			{#each previewMarks(deck, checking.plan) as result (result)}
				<li class="grid gap-1 border-b px-3 py-2 wrap-anywhere" data-emphasis-preview>
					<span class="text-muted-foreground">{result.row + 1}번 · {result.label}{result.name ? ' · ' + result.name : ''} · 변경 후</span>
					<span class="whitespace-pre-wrap">{#each result.runs as run (run.start)}<span
						class={[run.bold && 'font-bold', run.accent && 'text-selected']} title={run.accent ? '강조색' : undefined}
					>{run.text}</span>{:else}글 삭제{/each}</span>
				</li>
			{/each}
		{/if}
		{#if checking?.plan.shared}
			<li class="grid gap-2 bg-muted px-3 py-2 wrap-anywhere">
				{#if checking.plan.shared.parts.length}
					<strong>다음 자리도 함께 바뀝니다.</strong>
					{#each checking.plan.shared.parts as line (line)}<span>{line}</span>{/each}
				{/if}
				{#if checking.plan.shared.versions.length}
					<strong>다음 슬라이드의 다른 버전도 함께 바뀝니다.</strong>
					<ul aria-label="함께 바뀌는 다른 버전" class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1.5">
						{#each checking.plan.shared.versions as { row, names } (row)}
							<li class="col-span-full grid grid-cols-subgrid items-start">
								<span class="text-right font-semibold whitespace-nowrap tabular-nums">{row + 1}번<span class="sr-only">,</span></span>
								<span class="min-w-0 break-keep">
									{#each names as name, i (name)}
										{i ? ' ' : ''}<span class="inline-block max-w-full align-top">{name.includes(',') ? '‘' + name + '’' : name}{i + 1 < names.length ? ',' : ''}</span>
									{/each}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</li>
		{/if}
		{#each checking?.plan.positions ?? hits as hit, i (hit)}
			{const context = $derived(contextOf(hit))}
			{const selected = $derived(!checking && index === i)}
			<li>
				<button type="button" class={['grid w-full gap-1 border-b px-3 py-2 text-left wrap-anywhere focus-visible:outline-2 focus-visible:-outline-offset-2',
					selected ? 'bg-selected/12' : 'enabled:hover:bg-muted']} aria-current={selected ? 'true' : undefined}
					disabled={!!checking} onclick={() => select(i)}>
					<span class={selected ? 'font-medium text-selected' : 'text-muted-foreground'}>{hit.row + 1}번 · {context.label}</span>
					<span class="whitespace-pre-wrap">{context.before}<mark>{context.match}</mark>{context.after}</span>
					{#if hit.blocked}
						<span class="text-muted-foreground">{hit.blocked === 'missing' ? '컴포넌트를 찾을 수 없어' : '컴포넌트의 버전이 달라'} 여기서는 바꿀 수 없습니다.</span>
					{/if}
				</button>
			</li>
		{/each}
	</ol>
	{#if checking}
		<div class="flex shrink-0 flex-wrap justify-end gap-2 border-t px-3 py-2">
			<Button class={touch} bind:ref={cancelButton} variant="outline" disabled={!!pending} onclick={cancel}>취소</Button>
			<Button class={[touch, 'bg-clip-border']} disabled={!!pending || !view.writable} onclick={() => checking && apply(checking)}>{checking.plan.positions.length}곳 바꾸기</Button>
		</div>
	{/if}
</div>

<style>
	label { display: flex; align-items: center; gap: 0.375rem; min-height: 1.75rem; }
	input[type="checkbox"] { transform: translateY(-1px); }
	@media (hover: none), (width < 40rem) { label { min-width: 2.75rem; min-height: 2.75rem; } }
	mark { background: transparent; color: inherit; font-weight: 600; text-decoration: underline; }
</style>
