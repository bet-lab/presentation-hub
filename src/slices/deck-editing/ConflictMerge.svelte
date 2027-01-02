<script lang="ts">
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import type { MergeSide } from './conflict-plan.client.ts';
	import { brief, mergeView } from './conflict-view.client.ts';
	import ConflictPreview from './ConflictPreview.svelte';
	import type { EditorSession } from './editor-session.client.ts';
	import type { PreviewGenerationJson } from './preview.client.ts';
	import type { DeckSaveState } from './save.client.ts';

	let { save, session, offline, restore }: {
		save: DeckSaveState; session: EditorSession; offline: boolean; restore(event: Event): void;
	} = $props();
	const uid = $props.id();
	const sides = ['mine', 'theirs'] as const;
	const picks = new SvelteMap<string, MergeSide>();
	let submitted: { number: number; picks: [string, MergeSide][] } | null = null;
	const expanded = new SvelteSet<number>();
	let showKept = $state(false);
	let shown = $state(false);
	let number = $state(0);
	let view = $state.raw<(ReturnType<typeof mergeView> & { generation: PreviewGenerationJson; reselected: boolean }) | null>(null);
	const names = $derived(view?.reselected ? { mine: '직전 선택', theirs: '먼저 저장된 판' } : { mine: '내 편집', theirs: '다른 곳의 변경' });
	let issue = $state('');
	let viewport = $state<DOMRectReadOnly>();
	let contents = $state<DOMRectReadOnly>();
	const count = $derived(view?.choices.length ?? 0);
	const detached = $derived.by(() => {
		const removed: number[] = [];
		if (shown && view && picks.size === count) session.planConflict(number)?.resolve(picks, removed);
		return removed;
	});
	const onlyVersions = $derived(view?.choices.every((choice) => choice.selectionOnly));
	const mixed = $derived(!onlyVersions && view?.choices.some((choice) => choice.selectionOnly));
	// 같은 판을 다시 읽을 때는 잠시 번호만 사라진다. 그동안 선택은 간직하고 저장은 막는다.
	const waiting = $derived(shown && number !== save.conflict);
	const moved = $derived(waiting && save.conflict !== null);
	const locked = $derived(offline || !save.writable || save.readOnly);
	const ready = $derived(!!view && picks.size === count && !waiting && !locked);
	// 저장을 시작하면 쓰기가 잠시 잠긴다. 닫히는 동안 남은 창에서 그 잠금을 오류로 알리지 않는다.
	const notice = $derived(!shown ? '' : moved ? '덱이 또 바뀌었습니다. 취소하고 다시 확인해 주세요.' :
		offline ? '연결이 끊겼습니다. 다시 연결되면 저장할 수 있습니다.' :
		waiting ? (save.error ?? '덱이 바뀌었는지 확인하고 있습니다.') :
		locked ? (save.hold ?? '지금은 이 덱을 저장할 수 없습니다.') : issue);

	// 답을 잃어 다시 연 사이에 저장이 확인될 수 있다. 조회 중에도 충돌 번호는 잠시 비어 있다.
	$effect(() => {
		if (save.label === '저장됨') {
			submitted = null;
			shown = false;
		}
	});

	export function open(current: number) {
		if (current !== save.conflict || locked) return;
		const plan = session.planConflict(current);
		const decks = session.saving.outside(current, 'merge');
		const { generation } = session.actions.current();
		number = current;
		picks.clear();
		expanded.clear();
		showKept = false;
		view = plan && !plan.blocked && decks ? {
			...mergeView(plan, decks, generation.sceneMetas.scenes), generation, reselected: decks.reselected === true
		} : null;
		// 세 판이 그대로인 미확인 요청에 한 번만 돌려준다. 이 창을 취소하면 다음에는 새로 고른다.
		if (view && submitted && session.saving.retryMergeFrom(current) === submitted.number) {
			for (const [key, side] of submitted.picks) picks.set(key, side);
		}
		submitted = null;
		issue = view ? '' : plan?.blocked ?? '두 덱의 변경을 확인하지 못했습니다. 취소하고 다시 확인해 주세요.';
		shown = true;
	}

	function submit() {
		if (!ready || save.conflict !== number) return;
		const failure = session.resolveConflict(number, picks);
		if (failure !== null) issue = failure;
		else {
			submitted = { number, picks: [...picks] };
			shown = false;
		}
	}
</script>

<Dialog.Root bind:open={shown} onOpenChangeComplete={(active) => { if (!active && !shown) view = null; }}>
	<Dialog.Content closable={false} onCloseAutoFocus={restore} data-merge-dialog data-toast-free
		class={['max-h-[calc(100dvh-2rem)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-y-auto wrap-anywhere',
			view?.choices.some((choice) => choice.slides.length) ? 'sm:max-w-[min(48rem,100vw-2rem)]' : 'sm:max-w-lg']}>
		<Dialog.Header>
			<Dialog.Title>변경 사항 합치기</Dialog.Title>
			<Dialog.Description aria-live="polite">
				{#if moved || !view}
					{notice}
				{:else if detached.length}
					구역이 끊겨 {detached.join(', ')}번 슬라이드를 구역에서 뺍니다. 슬라이드와 노트는 남습니다.
				{:else if !count}
					따로 고를 항목이 없습니다. 양쪽 변경을 모두 함께 저장합니다.
				{:else if onlyVersions}
					쓸 버전만 고르세요. 두 버전의 내용과 나머지 변경은 모두 남습니다.
				{:else if mixed}
					서로 다르게 바뀐 항목만 고르세요. 나머지 변경은 모두 함께 저장합니다.
				{:else}
					아래 항목은 고른 쪽만 남습니다. 나머지 변경은 모두 함께 저장합니다.
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		<div class="-m-1 min-h-0 overflow-y-auto overscroll-contain p-1" bind:contentRect={viewport}>
			{#if view && !moved}
				<div class="grid gap-4" bind:contentRect={contents}>
					{#each view.choices as choice, index (choice.key)}
						{const full = $derived(expanded.has(index))}
						<fieldset class="min-w-0" data-merge-choice={index} disabled={locked}>
							<legend class="mb-1.5 max-w-full font-semibold">{brief(choice.heading, full)}</legend>
							{#if mixed}
								<p class="mb-1.5 text-muted-foreground">
									{choice.selectionOnly ? '쓸 버전만 고르세요. 두 버전의 내용은 모두 남습니다.' : '고른 쪽만 남습니다.'}
								</p>
							{/if}
							<div class="grid grid-cols-2 gap-2 max-[22rem]:grid-cols-1">
								{#each sides as side (side)}
									{const deck = $derived(view?.decks[side])}
									{const detail = $derived(uid + '-detail-' + index + '-' + side)}
									<label data-merge-side={side}
										class="flex min-h-11 min-w-0 cursor-pointer flex-col gap-2 rounded-md border bg-background p-2 hover:bg-muted has-checked:border-selected has-checked:bg-selected/5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-ring has-disabled:cursor-default sm:p-3">
										<span class="flex items-center gap-1.5 font-semibold">
											<input type="radio" class="size-4 shrink-0 accent-selected" name={uid + '-' + index} value={side}
												aria-label={names[side]} aria-describedby={detail} checked={picks.get(choice.key) === side}
												onchange={() => { picks.set(choice.key, side); issue = ''; }} />
											{names[side]}
										</span>
										<span id={detail} class="grid gap-2">
											{#if choice[side] !== undefined}
												<span class="whitespace-pre-wrap">{brief(choice[side], full)}</span>
											{/if}
											{#each full ? choice.slides : choice.slides.slice(0, 2) as slide (slide.id)}
												{const segment = $derived(slide[side])}
												{const version = $derived(segment?.takes?.find((take) => take.use))}
												<span class="grid gap-1.5">
													{#if choice.slides.length > 1}<strong>{brief(slide.title, full)}</strong>{/if}
													{#if segment}
														{#if deck}
															<ConflictPreview {deck} {segment} generation={view.generation} files={session.unsaved} title={slide.title + ' · ' + names[side]} />
														{/if}
														{#if version}<span class="font-medium">쓰는 버전 · {version.name}</span>{/if}
														{#each full ? slide.rows : slide.rows.slice(0, 5) as row, i (i)}
															<span class="grid">
																<span class="text-2xs text-muted-foreground">{row.name}</span>
																<span class="whitespace-pre-wrap">{brief(row[side], full)}</span>
															</span>
														{/each}
													{:else}
														<span class="text-destructive">슬라이드 삭제</span>
													{/if}
												</span>
											{/each}
										</span>
									</label>
								{/each}
							</div>
							{#if choice.more}
								<Button variant="outline" class="mt-1.5" aria-expanded={full}
									onclick={() => { if (full) expanded.delete(index); else expanded.add(index); }}>
									{full ? '차이 접기' : '차이 모두 보기'}
								</Button>
							{/if}
						</fieldset>
					{/each}
					{#if view.combined.length || view.kept.mine || view.kept.theirs}
						<div class="grid gap-1 rounded-md bg-muted p-3">
							<strong>함께 저장할 변경</strong>
							{#each showKept ? view.combined : view.combined.slice(0, 3) as item, i (i)}
								<div data-merge-combined>
									<p>{brief(item.title, showKept)} · {item.version ? '「' + item.version + '」 버전을 쓰고 수정한 내용도 남깁니다.' : '버전 선택과 내용 수정을 함께 남깁니다.'}</p>
									{#each showKept ? item.changes : item.changes.slice(0, 3) as change, at (at)}
										<p class="whitespace-pre-wrap"><span class="text-muted-foreground">{change.name}</span> · {brief(change.value, showKept)}</p>
									{/each}
								</div>
							{/each}
							{#each sides as side (side)}
								{#if view.kept[side]}<p>{names[side]} · {brief(view.kept[side], showKept)}</p>{/if}
							{/each}
							{#if view.more}
								<Button variant="outline" class="justify-self-start" aria-expanded={showKept} onclick={() => showKept = !showKept}>
									{showKept ? '함께 저장할 변경 접기' : '함께 저장할 변경 모두 보기'}
								</Button>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		</div>
		<div class="relative grid gap-2">
			{#if view && !moved && viewport && contents && contents.height > viewport.height}
				<hr class="absolute inset-x-0 -top-2" aria-hidden="true" />
			{/if}
			{#if notice && view && !moved}<p class="text-warning" role="alert">{notice}</p>{/if}
			<Dialog.Footer class="flex-row flex-wrap items-center justify-end">
				{#if count && !moved}
					<span class="mr-auto text-2xs text-muted-foreground tabular-nums" role="status">{picks.size} / {count} 선택</span>
				{/if}
				<Dialog.Close class={buttonVariants({ variant: 'outline', class: 'min-w-11' })}>취소</Dialog.Close>
				<Button disabled={!ready} onclick={submit}>합쳐서 저장</Button>
			</Dialog.Footer>
		</div>
	</Dialog.Content>
</Dialog.Root>
