<!-- 확정하지 못하고 탭이 닫힌 글. 이 브라우저에만 남아 있고, 이어서 쓰거나 버리기 전까지 무대 위에 보인다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { writeClipboard } from '$hub-ui/parts/clipboard.ts';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorView } from './editor.client.ts';
	import { clockIn } from './history.client.ts';
	import { cellName, type KeptDraft, type Leftover } from './kept-drafts.client.ts';
	import { segmentName } from './segment-reference.client.ts';
	import { usedId } from './takes.client.ts';

	let { view, rows, resume, discard, closed }: {
		view: EditorView; rows: Leftover[]; resume(draft: KeptDraft): void; discard(draft: KeptDraft): void;
		/** 남은 글이 모두 없어졌다 */
		closed(): void;
	} = $props();
	const uid = $props.id();
	const clock = clockIn();
	let list = $state<HTMLElement>();
	const deck = $derived(view.peek?.now ?? view.deck);
	/** 덱을 고칠 수 없는 동안에는 이어서 쓰지 못한다. 글은 복사해 갈 수 있다 */
	const locked = $derived(!view.writable && !view.peek);
	/** 구간의 번호와 제목은 지금 덱의 것이다. 지워진 구간은 적어 둔 이름으로 알린다 */
	const place = ({ segment, name, at, label }: KeptDraft) =>
		[segment === null ? '' : segmentName({ ...view, deck }, segment) ?? name, cellName({ at, label })].filter(Boolean).join(' · ');
	const segmentOf = ({ segment }: KeptDraft) => deck.segments.find(({ id }) => id === segment);
	const takeOf = (draft: KeptDraft) => segmentOf(draft)?.takes?.find(({ id }) => id === draft.take);
	function missing(draft: KeptDraft) {
		const segment = segmentOf(draft);
		if (draft.segment !== null && !segment) return '슬라이드가 삭제되어';
		return segment && draft.take !== undefined && usedId(segment) !== draft.take && !takeOf(draft) ? '버전이 삭제되어' : '그 칸을 열 수 없어';
	}
	const reasons = {
		open: () => '', gone: (draft: KeptDraft) => missing(draft) + ' 이어서 쓸 수 없습니다.',
		moved: () => '그사이 목록이 바뀌어 어느 항목에 쓰던 글인지 알 수 없습니다.', old: () => '7일이 지나 이어서 쓸 수 없습니다.',
		unused: (draft: KeptDraft) => `「${takeOf(draft)?.name ?? ''}」 버전에 쓰던 글입니다. 그 버전으로 바꾸면 이어서 쓸 수 있습니다.`
	};

	async function copy(text: string) {
		try {
			await writeClipboard(text);
			showResult('글을 복사했습니다.', { id: 'deck-clip' });
		} catch {
			showFailure('글을 클립보드에 담지 못했습니다.', () => void copy(text));
		}
	}
	async function drop(draft: KeptDraft, index: number) {
		const end = closed;
		discard(draft);
		await tick();
		const next = list?.querySelectorAll<HTMLElement>('[data-kept-draft]');
		if (next?.length) next[Math.min(index, next.length - 1)].querySelector('button')?.focus();
		else end();
	}
	const touch = '[@media(hover:none)]:h-11';
</script>

<section class="grid gap-2 border-b bg-muted px-3 py-2" aria-labelledby={uid + '-title'} data-kept-drafts bind:this={list}>
	<div role="alert"><h2 id={uid + '-title'} class="font-medium text-warning">저장하지 못한 글이 있습니다.</h2></div>
	<ul class="grid max-h-56 gap-2 overflow-y-auto">
		{#each rows as { draft, state }, index (draft.key)}
			<li class="flex flex-wrap items-start justify-between gap-2" data-kept-draft>
				<div class="grid min-w-0 grow basis-56 gap-1">
					<p><span class="font-medium">{place(draft)}</span> <span class="whitespace-nowrap text-muted-foreground">{clock.day(draft.time, Date.now())} {clock.time(draft.time)}</span></p>
					<p class="line-clamp-2 break-words whitespace-pre-line text-muted-foreground">{draft.text}</p>
					{#if state !== 'open'}<p class="text-warning">{reasons[state](draft)} 필요하면 복사해 옮겨 적으세요.</p>{/if}
				</div>
				<div class="flex gap-1">
					{#if state === 'open'}
						<Button size="sm" variant="outline" class={touch} disabled={locked} onclick={() => resume(draft)}>이어서 쓰기</Button>
					{/if}
					{#if state !== 'open' || locked}
						<Button size="sm" variant="outline" class={touch} onclick={() => copy(draft.text)}>복사</Button>
					{/if}
					<Button size="sm" variant="ghost" class={touch} onclick={() => drop(draft, index)}>버리기</Button>
				</div>
			</li>
		{/each}
	</ul>
</section>
