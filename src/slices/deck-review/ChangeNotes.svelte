<!-- 고칠 점. 구간마다 여러 개를 적어 두고 위의 단추로 한꺼번에 보낸다 -->
<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { onMount, tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { stopName } from './change-list.client.ts';
	import { revealEntry } from './note-position.client.ts';
	import { placeKey, type Draft, type Focus, type Note } from './notes.client.ts';
	import type { ReviewView } from './review-view.svelte.ts';

	let { view, input = $bindable(null) }: { view: ReviewView; input?: HTMLTextAreaElement | null } = $props();
	const id = $props.id();
	const mine = $derived(view.row ? view.notesOf(view.row.id) : []);
	const focus = $derived(view.focus);
	/** 합치는 동안 적은 글은 합친 뒤에 갈 곳이 없다. */
	const landing = $derived(view.review.doing === 'land');
	const tall = '[@media(hover:none)]:min-h-11';

	/** 터치로 글을 쓰기 시작하거나 글줄이 늘었을 때도 남기기가 가리지 않게 한다. */
	async function typing(event: Event) {
		if (event instanceof InputEvent && event.isComposing) return;
		await tick();
		if (focus && input && !view.reading && !view.waiting) revealEntry(input, 'input');
	}
	onMount(() => {
		const viewport = window.visualViewport;
		viewport?.addEventListener('resize', typing);
		return () => viewport?.removeEventListener('resize', typing);
	});

	/** 그림 쪽이 달라도 본문과 같은 번호 차례로 읽는다. */
	function ordered(target: Focus) {
		return [...target.marks, ...target.reference?.marks ?? []].sort((a, b) => a.n - b.n).map((mark) => {
			const live = target.reference?.marks.includes(mark);
			const label = (live ? '라이브 참고 · ' : '실험 · ') + view.pointing.pointLabel(mark);
			return { n: mark.n, label, live, number: view.pointing.markName(mark.n) };
		});
	}
</script>

{#snippet labels(target: Focus, note?: Note, stray = false)}
	<ul class="mt-1 grid gap-0.5 text-xs" data-review-marks>
		{#each ordered(target) as { n, live, label, number } (n)}
			<li class="flex min-w-0 items-center gap-2" data-review-mark={n}>
				{#if stray || !view.current(target) || note?.gone}
					<span class="min-w-0 wrap-anywhere">{label}</span>
				{:else}
					<button type="button" class={['min-w-0 text-left wrap-anywhere underline underline-offset-4', tall]}
						disabled={view.waiting} title={note ? '그림에서 보기' : '그림에서 다시 고르기'}
						onclick={() => view.point(live ? 'now' : 'next', note ? undefined : n, note)}>{label}</button>
				{/if}
				{#if !note && !stray}
					<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:size-11" aria-label={number + ' 표시 삭제'} disabled={landing || view.waiting}
						onclick={() => view.write(view.draft.replaceAll(number, ''))}><X /></Button>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet written(place: string, item: Note | Draft, erase: () => void, stray = false)}
	<li class="mt-1.5 flex items-start justify-between gap-2 rounded-md bg-muted py-1.5 pr-1.5 pl-2.5 text-xs" data-note>
		<div class="min-w-0">
			<p class="wrap-anywhere whitespace-pre-line">{#if place}<span class="mr-1.5 text-muted-foreground">{place}</span>{/if}{item.text}</p>
			{#if item.focus}
				{@render labels(item.focus, 'id' in item ? item : undefined, stray)}
				{#if 'gone' in item && item.gone}
					<p class="mt-0.5 text-xs font-medium text-warning break-keep">처음 가리킨 그림을 확인하지 못해 저장하지 않았습니다. 대상을 다시 고르세요.</p>
				{/if}
				{#if 'id' in item && !stray && view.row?.next}
					<Button variant="outline" class={['mt-1', tall]} disabled={!view.canResume(item)} onclick={() => view.resume(item)}>메모 수정</Button>
				{/if}
			{:else if 'gone' in item && item.gone}
				<p class="mt-0.5 text-2xs font-medium text-warning break-keep">실험에 가리킬 슬라이드가 없어 보내지 못했습니다. 부탁할 글로 전하거나 삭제하세요.</p>
			{/if}
		</div>
		<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:size-11" aria-label="고칠 점 삭제" title="삭제" disabled={view.waiting || !!view.review.doing} onclick={erase}><X /></Button>
	</li>
{/snippet}

{#if view.row}
	<section aria-labelledby={id} data-notes>
		<h3 {id} class="text-xs font-semibold">고칠 점</h3>
		{#if mine.length}
			<ul>{#each mine as note (note.id)}
				{@render written(note.stop || note.focus ? stopName(note.stop) : '', note, () => view.remove(note))}
			{/each}</ul>
		{/if}
		{#if view.review.changes?.blocks.some(({ code }) => code === 'readonly')}
			<p class="mt-1 text-xs text-muted-foreground break-keep">읽기 전용입니다. 고칠 점을 적고 부탁할 글로 복사하세요.</p>
		{/if}
		{#if focus}
			<div aria-live="polite" class="mt-2 text-xs" data-point-draft>
				<p class="text-muted-foreground">실험 {stopName(focus.stop)}에 남길 메모</p>
				{@render labels(focus)}
				{#if !focus.marks.length}<p class="text-warning">라이브는 참고용입니다. 실험에서 고칠 곳을 골라 주세요.</p>{/if}
				{#if !view.current(focus) && !view.review.doing}
					<p class="text-warning break-keep">이전 판에 남긴 표시입니다. 원래 대상이 그대로인지 저장할 때 확인합니다.</p>
					{#if view.canPoint}
						<Button variant="outline" class={['mt-1', tall]} onclick={() => { view.clearMarks(); view.point(); }}>표시 지우고 다시 고르기</Button>
					{/if}
				{/if}
			</div>
		{/if}
		<form class="mt-1.5 flex items-end gap-2" onsubmit={(event) => { event.preventDefault(); view.leave(); }}>
			<Textarea bind:ref={input} bind:value={() => view.draft, (text) => view.write(text)} rows={2} class="min-h-14 resize-y" aria-labelledby={id} placeholder="이 슬라이드에서 고칠 점을 적습니다." disabled={landing}
				onfocus={typing} oninput={typing}
				onkeydown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); view.leave(); } }} />
			<Button type="submit" variant="outline" size="lg" class="[@media(hover:none)]:h-11" disabled={view.waiting || !view.draft.trim() || view.full || landing || focus?.marks.length === 0}>남기기</Button>
		</form>
		{#if view.full}<p class="mt-1.5 text-2xs text-muted-foreground break-keep">고칠 점은 한 번에 {view.notes.length}개까지 보냅니다. 먼저 보낸 뒤 이어서 적으세요.</p>{/if}
	</section>
{/if}
{#if view.strays.notes.length || view.strays.drafts.length}
	<section aria-labelledby={id + '-strays'} data-strays>
		<h3 id={id + '-strays'} class="text-xs font-semibold">지금 목록에 없는 슬라이드에 적은 고칠 점</h3>
		<ul>
			{#each view.strays.notes as note (note.id)}{@render written(note.title, note, () => view.remove(note), true)}{/each}
			{#each view.strays.drafts as draft (placeKey(draft.deck, draft.segment))}{@render written(draft.title + ' · 남기지 않은 글', draft, () => view.erase(draft), true)}{/each}
		</ul>
	</section>
{/if}
