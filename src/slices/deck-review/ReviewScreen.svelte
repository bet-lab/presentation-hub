<!-- 실험 하나의 비교. 위의 막대에서 승인하거나 돌려보내고, 왼쪽 목록에서 고른 구간을 오른쪽에서 견준다 -->
<script lang="ts">
	import Copy from '@lucide/svelte/icons/copy';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import { afterNavigate as trackSource } from '$app/navigation';
	import { onMount, untrack, type Component } from 'svelte';
	import { resolve } from '$app/paths';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { reviewScope } from './review-scope.svelte.ts';
	import { needsConfirmation } from './changes.wire.ts';
	import ChangeDetail from './ChangeDetail.svelte';
	import ChangeList from './ChangeList.svelte';
	import ChangeNotes from './ChangeNotes.svelte';
	import { summaryText } from './change-list.client.ts';
	import ReviewDialogs from './ReviewDialogs.svelte';
	import type { SceneMeta } from './changed-values.wire.ts';
	import { createReviewView, type ReviewInput } from './review-view.svelte.ts';

	let { name, metas, register, ChangedFiles, ...input }: Omit<ReviewInput, 'base' | 'scenes'> & {
		/** 앞의 것이 앞선다. 세대가 없는 쪽은 비어 있다. */
		metas: readonly ({ scenes: SceneMeta[] } | undefined)[];
		ChangedFiles: Component<{ workspace: string; files: readonly string[] }>;
		register: (place: { id: string; title: string; slide?: { id: string; number: number; beat: number } } | null) => () => void;
	} = $props();
	const scenes = $derived(metas.flatMap((meta) => meta?.scenes ?? []));
	const view = untrack(() => createReviewView({ ...input, name, base: resolve('/').slice(0, -1), scenes: () => scenes }));
	const id = $props.id();
	const reasons = {
		content: '내용이 바뀌었습니다. 다시 보세요.',
		owner: '편집권이 바뀌었습니다. 다시 읽어 주세요.',
		revision: '다시 읽어 주세요.'
	};
	const TALL = '[@media(hover:none)]:h-11';

	const { Scope, manager } = reviewScope();
	let asking = $state(false);
	let requestedTag = $state('');
	let origin = $state<string>();
	trackSource(({ from }) => {
		if (from?.route.id === '/(hub)/w/[name]/decks/[id]/edit' && from.params?.name === name) {
			origin = from.url.pathname + from.url.search + from.url.hash;
		}
	});
	let root = $state<HTMLElement>();
	const review = $derived(view.review);
	const changes = $derived(review.changes);
	const deck = $derived(view.deck);
	const unreadable = $derived(!!deck && deck.kind !== 'removed' && !deck.canvas.next);
	const total = $derived(view.decks.reduce((sum, { segments }) => sum + segments.length, 0));
	const outside = $derived(changes?.outside.filter((path) => !changes.setup.some((file) => file === path)) ?? []);
	const some = $derived(!!deck || !!outside.length || !!view.pending);
	const empty = $derived(!some && !changes?.blocks.length);
	const conflict = $derived(changes?.blocks.some(({ code }) => code === 'conflict' || code === 'both' || code === 'catchup'));
	const confirm = $derived(!!changes && (view.pending > 0 || needsConfirmation(changes)));
	const summary = $derived(!deck ? outside.length ? `슬라이드 밖의 파일 ${outside.length}개가 바뀌었습니다.` : '바뀐 슬라이드가 없습니다.'
		: unreadable ? '실험의 덱 파일을 읽을 수 없습니다.' : summaryText({ ...view.summary, kind: deck.kind }));
	/** 저장만 안 한 실험이면 바뀐 구간은 없어도 부탁할 말이 있다. */
	const barred = $derived(some || !!changes?.blocks.length);
	const notice = $derived(!!changes && (!!review.stale || !!review.problem || !!review.failure || changes.blocks.length > 0));

	$effect(() => {
		if (!deck || unreadable || review.landed || deck.kind === 'removed') return register(null);
		const row = view.row;
		const place = { id: deck.id, title: deck.title };
		// 삭제된 장의 위치로 보내면 다른 장이 열릴 수 있다.
		if (!row?.next) return register(place);
		return register({ ...place, slide: { id: row.id, number: row.next.number, beat: Math.min(view.stop, row.next.count - 1) } });
	});

	/** 합친 구간에서 연다. 지운 구간은 라이브에 없으므로 덱의 처음에서 연다. */
	const landed = $derived.by(() => {
		const id = deck?.id ?? '';
		return view.row?.next ? resolve(`/(hub)/(live)/decks/[id]/edit?segment=${encodeURIComponent(view.row.id)}`, { id }) : resolve('/(hub)/(live)/decks/[id]/edit', { id });
	});

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			showResult('복사했습니다.');
		} catch {
			showFailure('클립보드에 담지 못했습니다.', () => void copy(text), '다시 복사');
		}
	}
	function approve() {
		if (!changes || !view.approvable || review.failure) return;
		if (!confirm) return void view.land();
		requestedTag = changes.tag;
		asking = true;
	}
	// 확인 도중 편집권이나 판이 바뀌면 새 범위를 이전 확인으로 합치지 않는다.
	$effect(() => {
		if (asking && (requestedTag !== changes?.tag || !view.approvable || review.failure)) asking = false;
	});
	onMount(() => manager.attach({
		name, scope: () => review.stale || review.failure || review.landed ? null : changes,
		canApprove: (tag) => changes?.tag === tag && view.approvable && !review.failure,
		// 관리 창에서 시작해도 적어 둔 고칠 점과 미리 본 판을 지킨다.
		approve() {
			if (!changes || !view.approvable || review.failure) return;
			requestedTag = changes.tag;
			asking = true;
		},
		back: view.back
	}));

	const keys = new Map([['ArrowUp', () => view.step(-1)], ['ArrowDown', () => view.step(1)], ['ArrowLeft', () => view.turn(-1)], ['ArrowRight', () => view.turn(1)]]);
	/** 입력·조합·메뉴와 그림 안의 방향키는 그 자리에서 처리한다. Esc는 글을 간직하고 비교로 돌아간다. */
	function keyboard(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
			!view.row || review.landed || document.querySelector('[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"]')) return;
		if (view.picking && event.key === 'Escape') {
			event.preventDefault();
			view.closePicker();
			root?.querySelector<HTMLButtonElement>('[data-point-request]')?.focus({ preventScroll: true });
			return;
		}
		if (event.target instanceof Element && event.target.closest('input,select,textarea,pre,[contenteditable],[role="textbox"],[data-slot=sidebar]')) return;
		if (event.code === 'KeyR' || event.key.toLowerCase() === 'r') {
			if (!event.repeat && view.canPoint && !view.picking) {
				event.preventDefault();
				view.point();
			}
			return;
		}
		const run = keys.get(event.key);
		if (!run) return;
		event.preventDefault();
		run();
	}
</script>

<svelte:window onkeydown={keyboard} />

{#snippet decide(place: string)}
	<Button size="lg" variant="outline" class={['ask', TALL]} aria-label="부탁할 글 복사" title="부탁할 글 복사" disabled={view.waiting} onclick={() => copy(view.ask())}><Copy /><span>부탁할 글 복사</span></Button>
	{#if view.notes.length}
		<Button size="lg" class={TALL} disabled={!view.returnable} onclick={() => view.giveBack()}>{review.doing === 'return' ? '보내는 중' : `고칠 점 ${view.notes.length}개 요청으로 저장`}</Button>
	{/if}
	<Button size="lg" class={TALL} variant={view.notes.length || conflict ? 'outline' : 'default'} disabled={!view.approvable || !!review.failure} aria-describedby={notice ? id + '-notice' : undefined}
		data-approve={place} onclick={approve}>{review.doing === 'land' ? '합치는 중' : confirm ? '합칠 범위 확인' : '라이브에 합치기'}</Button>
{/snippet}
{#snippet again()}
	<Button size="lg" variant="outline" class={TALL} disabled={review.reading || !!review.doing} onclick={view.reload}>{review.reading ? '읽는 중' : '다시 읽기'}</Button>
{/snippet}

<div class="changes" bind:this={root} data-changes>
	{#if review.landed}
		<section class="grid justify-items-start gap-3 p-page md:p-6" role="status" data-landed>
			<h2 class="text-xl font-semibold">라이브에 합쳤습니다.</h2>
			<p class="text-muted-foreground break-keep">{total ? `슬라이드 ${total}장이 라이브 덱에 들어갔습니다. 덱 이력에서 합치기 전으로 되돌릴 수 있습니다.` : '실험에서 바꾼 파일이 라이브에 들어갔습니다.'}</p>
			{#each review.looks as line, index (index)}<p class="text-muted-foreground break-keep wrap-anywhere">{line}</p>{/each}
			{#if deck && deck.kind !== 'removed'}
				<Button size="lg" class={TALL} href={landed}>라이브 덱 열기</Button>
			{:else}
				<Button size="lg" class={TALL} href={resolve('/(hub)/(live)/decks')}>라이브 덱 목록 열기</Button>
			{/if}
		</section>
	{:else if !changes}
		<section class="grid justify-items-start gap-3 p-page md:p-6" data-reading={review.reading}>
			{#if review.failure && !review.reading}
				<p role="alert" class="break-keep">{review.failure.message}</p>
				{@render again()}
			{:else}
				<p role="status" class="text-muted-foreground">바뀐 슬라이드를 찾고 있습니다.</p>
			{/if}
		</section>
	{:else}
		{#if empty}
			<section class="mx-auto my-page grid w-[calc(100%-2*var(--spacing-page))] max-w-lg min-w-0 gap-4 rounded-xl border bg-background p-4 sm:p-5" data-scope-card data-empty>
				<div class="flex min-w-0 items-center justify-between gap-2">
					<h2 class="flex shrink-0 items-center gap-2 text-base font-semibold"><GitBranch class="size-5 text-selected" aria-hidden="true" />변경 비교</h2>
					<span class="truncate text-sm font-medium text-muted-foreground" title={name}>{name}</span>
				</div>
				<Scope {changes} />
				<div class="flex flex-wrap items-center justify-between gap-2 border-t pt-3" data-scope-actions>
					<Button variant="ghost" class={TALL} onclick={(event) => manager.open(event.currentTarget)}>실험 관리</Button>
					<Button variant="outline" class={TALL} href={origin ?? resolve('/(hub)/w/[name]/decks', { name })}>편집으로 돌아가기</Button>
				</div>
			</section>
		{:else if barred}
			<div class="top border-b bg-background" data-changes-bar>
				<div class="min-w-0 grow">
					{#if view.decks.length > 1}
						<select aria-label="바뀐 덱" class="h-control max-w-full rounded-md border border-input bg-background px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:h-11"
							value={deck?.id} disabled={view.waiting} onchange={(event) => view.chooseDeck(event.currentTarget.value)}>
							{#each view.decks as item (item.id)}<option value={item.id}>{item.title} ({item.segments.length})</option>{/each}
						</select>
					{:else}
						<h2 class="truncate text-sm font-semibold" title={deck?.title ?? name}>{deck?.title ?? name}</h2>
					{/if}
					<Scope {changes} display="bar" />
					<p class="text-xs text-muted-foreground break-keep" data-summary>{summary}</p>
				</div>
				<div class="actions">{@render decide('top')}</div>
			</div>
		{/if}
		{#if notice}
			<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-muted px-page py-2 text-xs break-keep" data-notice>
				<div id={id + '-notice'} class="grid min-w-0 gap-1 wrap-anywhere" role={review.problem ? 'alert' : 'status'}>
					{#if review.stale}
						<p class="font-semibold">{reasons[review.stale]}</p>
					{/if}
					{#if review.failure}<p>{review.failure.message}</p>{/if}
					{#if review.problem}
						{#each review.problem.lines as line, index (index)}<p class={index ? '' : 'font-semibold'}>{line}</p>{/each}
						{#if review.problem.decks.length}
							<p><a class="underline underline-offset-4" href={resolve('/(hub)/w/[name]/requests', { name })}>요청 목록 열기</a></p>
						{/if}
					{/if}
					{#each changes.blocks as { code, message }, index (index)}
						{#if !review.problem?.lines.includes(message)}
							{@const end = message.indexOf('. ') + 1 || message.length}
							<p data-block={code}><strong class="font-semibold">{message.slice(0, end)}</strong>{message.slice(end)}</p>
						{/if}
					{/each}
				</div>
				<div class="flex flex-wrap gap-2">
					{@render again()}
					{#if conflict}
						<Button size="lg" class={TALL} disabled={!!review.doing} onclick={(event) => manager.open(event.currentTarget)}>실험 관리 열기</Button>
					{/if}
				</div>
			</div>
		{/if}
		{#if deck && view.row}
			<div class="body">
				<ChangeList {view} {outside} {ChangedFiles} {name} />
				<ChangeDetail {view} row={view.row} {name} />
			</div>
		{:else if some}
			<div class="body">
				<ChangeList {view} {outside} {ChangedFiles} {name} />
				<section class="grid content-start gap-3 p-page">
					{#if unreadable}<p role="status">실험의 덱 파일을 읽을 수 없습니다.</p>{:else}<p>바뀐 슬라이드가 없습니다.</p>{/if}
					<ChangeNotes {view} />
				</section>
			</div>
		{:else if !empty}
			<section class="p-page md:p-6" data-empty><p>라이브와 달라진 슬라이드가 없습니다.</p></section>
		{/if}
		{#if barred}<div class={['bottom border-t bg-background', { full: view.notes.length }]} data-review-footer>{@render decide('bottom')}</div>{/if}
	{/if}
</div>

<ReviewDialogs {view} {name} {copy} bind:asking
	refocus={() => [...root?.querySelectorAll<HTMLElement>('.ask') ?? []].find((button) => button.checkVisibility())?.focus()}
	focusRetry={() => root?.querySelector<HTMLButtonElement>('[data-notice] button')?.focus()} />

<style>
	.changes { --review-bar: 3.75rem; container-type: inline-size; min-width: 0; }
	.top { position: sticky; top: var(--spacing-bar); z-index: 5; display: flex; align-items: center; gap: 0.75rem 1rem; min-height: var(--review-bar); padding: 0.5rem var(--spacing-page); }
	.actions { display: flex; flex-shrink: 0; gap: 0.5rem; }
	.body { display: grid; grid-template-columns: 17rem minmax(0, 1fr); align-items: start; }
	.bottom { display: none; }
	@container (max-width: 52rem) {
		.body { grid-template-columns: minmax(0, 1fr); }
	}
	@container (max-width: 40rem) {
		.actions { display: none; }
		.top { position: static; }
		.bottom { position: sticky; bottom: 0; z-index: 5; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; padding: 0.625rem var(--spacing-page); }
		.bottom :global(.ask) { margin-right: auto; }
		/* 돌려보내는 단추까지 셋이면 글이 다 들어가지 않는다. */
		.bottom.full :global(.ask span) { display: none; }
	}
</style>
