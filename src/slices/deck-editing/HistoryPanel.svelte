<!-- 덱의 지난 판을 고르는 오른쪽 칸. 이력을 연 동안에만 두고, 닫히면 지금 판으로 돌아간다. -->
<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { EditorView } from './editor.client.ts';
	import { clockIn, closedReason, createDeckHistory, currentCommit, versionNote, versionTitle, type HistoryState } from './history.client.ts';
	import type { DeckVersion } from './history.wire.ts';
	import type { DeckSaveState } from './save.client.ts';
	import { segmentRows } from './segment-list.client.ts';

	let { view, session, save, close }: { view: EditorView; session: EditorSession; save: DeckSaveState; close(): void } = $props();
	const uid = $props.id();
	const clock = clockIn();
	let list = $state.raw<HistoryState | null>(null);
	let title = $state<HTMLElement>();
	let rows = $state<HTMLElement>();
	const history = untrack(() => createDeckHistory({ session, save: () => save, publish: (next) => { list = next; } }));

	const versions = $derived(list?.versions ?? null);
	const latest = $derived(list ? currentCommit(list, save, view.savedTag) : undefined);
	const titles = $derived(new Map(segmentRows({ deck: view.peek?.now ?? view.deck, generation: view.generation }).rows.map((row) => [row.id, row.title])));
	const days = $derived.by(() => {
		const now = Date.now();
		const groups: { day: string; key: string; name: string; versions: DeckVersion[] }[] = [];
		for (const version of versions ?? []) {
			const day = clock.key(version.at);
			let group = groups.at(-1);
			if (group?.day !== day) {
				// 합친 브랜치나 되돌린 시계 때문에 같은 날이 떨어져 다시 나올 수 있다
				const turn = groups.filter((each) => each.day === day).length;
				groups.push(group = { day, key: day + '/' + turn, name: clock.day(version.at, now), versions: [] });
			}
			group.versions.push(version);
		}
		return groups;
	});
	/** 보이는 모양은 그대로 두고 누르는 자리만 44px로 넓힌다 */
	const tall = 'relative after:absolute after:inset-x-0 after:-inset-y-[11px] after:content-[""]';

	$effect(() => {
		const now = view;
		untrack(() => history.sync(now));
	});

	// 새 저장으로 목록을 다시 읽어도 보던 줄이 제자리에 있게 한다. 맨 위에 있으면 새 판을 보인다.
	$effect.pre(() => {
		void versions;
		const area = untrack(() => rows);
		if (!area || !area.scrollTop) return;
		const top = area.getBoundingClientRect().top;
		const kept = [...area.querySelectorAll('[data-version]')].find((row) => row.getBoundingClientRect().bottom > top);
		const at = kept?.getBoundingClientRect().top;
		void tick().then(() => { if (kept?.isConnected && at !== undefined) area.scrollTop += kept.getBoundingClientRect().top - at; });
	});

	onMount(() => {
		title?.focus({ preventScroll: true });
		title?.scrollIntoView({ block: 'nearest' });
		void history.start();
	});
	onDestroy(() => {
		history.dispose();
		session.peek(null);
	});
</script>

<section class="flex h-full min-h-0 min-w-0 flex-col bg-background text-xs" aria-labelledby={uid + '-title'} data-history>
	<header class="flex shrink-0 items-center justify-between gap-2 border-b py-2 pr-2 pl-3">
		<h2 id={uid + '-title'} class="scroll-mb-40 font-semibold outline-none" tabindex="-1" bind:this={title}>이력</h2>
		<Button variant="ghost" size="icon-sm" class={[tall, 'after:-left-[13px] after:-right-[9px]']} aria-label="이력 닫기" title="이력 닫기"
			onclick={close}><X aria-hidden="true" /></Button>
	</header>
	{#if list?.failed}
		<div class="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2">
			<p role="alert" class="text-destructive">{list.failed}</p>
			<Button variant="outline" size="sm" class={tall} onclick={() => void history.again()}>다시 읽기</Button>
		</div>
	{/if}
	{#if list?.issue}<p role="alert" class="shrink-0 px-3 py-2 text-destructive">{list.issue}</p>{/if}
	{#if versions && list}
		<div class="rows min-h-0 overflow-y-auto pb-4" data-history-rows bind:this={rows}>
			{#each days as group (group.key)}
				<h3 class="px-3 pt-3.5 pb-1 text-2xs font-semibold text-muted-foreground">{group.name}</h3>
				<ol>
					{#each group.versions as version (version.commit)}
						{@const reason = closedReason(list, version)}
						{@const note = versionNote(version, clock)}
						{@const current = view.peek ? view.peek.commit === version.commit : version.commit === latest}
						<li>
							<button type="button" class="version grid w-full items-baseline gap-x-2.5 px-3 py-2 text-left"
								class:hover:bg-accent={!reason} class:text-muted-foreground={reason} class:cursor-default={reason} class:current
								aria-current={current ? 'true' : undefined} aria-disabled={reason ? 'true' : undefined}
								data-version={version.commit} onclick={() => void history.open(version)}>
								<span class="tabular-nums">{clock.time(version.at)}</span>
								<span class="min-w-0 font-medium wrap-anywhere">{versionTitle(version, (id) => titles.get(id))}</span>
								{#if list.opening === version.commit}
									<LoaderCircle size={13} class="self-center motion-safe:animate-spin" aria-label="여는 중" />
								{:else if version.commit === latest}
									<span class="text-2xs text-muted-foreground">지금 판</span>
								{/if}
								{#if note}<span class="col-start-2 text-2xs text-muted-foreground">{note}</span>{/if}
								{#if reason}<span class="col-start-2 text-2xs text-muted-foreground">{reason}</span>{/if}
							</button>
						</li>
					{/each}
				</ol>
			{/each}
			{#if list.more !== null}
				<div class="px-3 pt-3">
					<Button variant="outline" size="sm" class={[tall, 'w-full']} disabled={list.reading} onclick={() => void history.more()}>이전 이력 더 보기</Button>
				</div>
			{/if}
		</div>
	{:else if !list?.failed}
		<p role="status" class="p-3 text-muted-foreground">이력을 읽는 중입니다.</p>
	{/if}
</section>

<style>
	/* 다시 읽은 목록의 자리는 위에서 맞춘다. 브라우저가 한 번 더 맞추지 않게 한다 */
	.rows { overflow-anchor: none; overscroll-behavior: contain; }
	.version { grid-template-columns: 2.5rem minmax(0, 1fr) auto; min-height: 2.75rem; }
	.version.current { background: var(--muted); }
	.version:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
	:global(.small) .rows { max-height: 50dvh; }
</style>
