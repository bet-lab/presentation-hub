<!-- 한 장의 그림과 글을 함께 확인한다. 저장과 읽기 권한은 편집기와 공유한다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { markName } from './object.values.ts';
	import { pinParts, type PinView, type Position, type PinTarget } from './pin.client.ts';
	import type { PinDraft } from './pin-draft.svelte.ts';
	import type { RequestRow } from './request.client.ts';
	import CopyPictureText from './CopyPictureText.svelte';
	import ObjectData from './ObjectData.svelte';
	import PinPlace from './PinPlace.svelte';
	import TargetData from './TargetData.svelte';

	let { draft, target, view, rows, name, locked, error, blocked, select, refresh, submit, cancel }: {
		draft: PinDraft;
		target: PinTarget;
		view: PinView;
		rows: readonly RequestRow[];
		name(segment: string): string | undefined;
		locked: boolean;
		error?: string | null;
		blocked?: string;
		select(position: Position): void;
		refresh(): void;
		submit(): void;
		cancel(): void;
	} = $props();

	const touch = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11';
	const { pointing, marks, changed, sending, picking, failure, uncertain, outgoing, frozen, original } = $derived(draft);

	/** 위치 확인으로 돌아갔으면 다음 누름이 방금 보던 번호를 덮어쓰지 않는다. */
	function locate(n: number) {
		if (draft.replacing) cancel();
		draft.locate(n);
	}
</script>

<div class={['border-b bg-background p-3', pointing && 'max-[24rem]:[@media(hover:none)]:px-2']} data-pin-side>
	<form class="grid scroll-mb-2 gap-3" aria-busy={!!sending}
		aria-labelledby="pin-composer-title" data-pin-composer onsubmit={(event) => { event.preventDefault(); submit(); }}>
		<div>
			<h3 id="pin-composer-title" class="font-semibold">요청 남기기</h3>
			<PinPlace target={draft.caption ?? target} {name} />
			{#if pointing}
				{#if draft.related}<p class="text-2xs text-muted-foreground">원래 요청은 유지하고 새 요청으로 연결합니다.</p>{/if}
				<p class="mt-1 text-xs">{marks.length ? '번호를 누르면 그 위치만 보입니다.' : '대상을 누르거나 영역을 드래그하세요.'}</p>
				{#if !view.savedTag && !blocked}<p class="mt-1 text-2xs text-muted-foreground">덱을 저장한 뒤 요청을 남깁니다.</p>{/if}
			{/if}
		</div>
		{#if draft.object}<ObjectData object={draft.object} />{/if}
		<div class="grid gap-1">
			<label for="pin-request-text">요청 내용</label>
			<Textarea id="pin-request-text" rows={2} class="max-h-56" bind:ref={draft.field} bind:value={() => draft.text, draft.updateText} readonly={!!sending || uncertain}
				onfocus={draft.revealWriting} oncompositionstart={() => draft.composing = true} oncompositionend={() => draft.composing = false} />
		</div>
		{#if pointing && marks.length}
			<div aria-live="polite" class="max-h-56 overflow-y-auto">
				<TargetData {target} active={draft.focused} locate={changed ? undefined : locate}>
					{#snippet controls(n)}
						<div class="flex gap-1">
							<Button class={[touch, 'max-[24rem]:[@media(hover:none)]:px-0.5']} size="sm" variant={draft.replacing === n ? 'outline' : 'ghost'} disabled={frozen || picking || !draft.canPick}
								aria-label={markName(n) + ' 다시 고르기'} aria-pressed={draft.replacing === n}
								onclick={(event) => {
									draft.replace(n);
									if (!event.detail && draft.replacing) draft.pointEntry?.focus({ preventScroll: true });
								}}>
								다시 고르기
							</Button>
							<Button class={touch} size="sm" variant="ghost" disabled={frozen || picking} aria-label={markName(n) + ' 삭제'}
								onclick={() => draft.removePoints([n])}>삭제</Button>
						</div>
					{/snippet}
				</TargetData>
			</div>
			{#if changed}<Button class={touch} variant="outline" size="sm" onclick={() => draft.removePoints(marks.map(({ n }) => n))}>표시 지우고 다시 고르기</Button>{/if}
		{/if}
		{#if sending}
			<p role="status">{sending === 'posting' ? '요청을 남기는 중입니다.' :
				error ? '요청 목록을 다시 불러오는 중입니다.' :
					locked ? '허브 밖에서 바뀐 파일을 확인하면 이어서 남깁니다.' : '덱 저장을 기다리는 중입니다.'}</p>
		{:else if blocked || failure}
			<p role="status" class="text-2xs break-words text-destructive" data-pin-error>{blocked ?? failure}</p>
		{/if}
		{#if uncertain}
			<p class="text-2xs">이미 저장됐을 수 있습니다. 요청 목록에서 같은 글을 먼저 확인해 주세요.</p>
			<Button class={touch} variant="outline" size="sm" onclick={refresh}>목록 다시 불러오기</Button>
			{#each rows.filter((item) => item.request?.text === outgoing) as match (match.file)}
				<p class="break-words text-2xs">{match.request && pinParts(match.request.target, name).join(' · ')} · {match.request?.at}</p>
			{:else}
				{#if !error}<Button class={touch} size="sm" variant="outline" onclick={() => draft.uncertain = false}>같은 글이 없어 다시 작성</Button>{/if}
			{/each}
		{/if}
		{#if original}<Button class={touch} size="sm" variant="outline" onclick={() => select(original)}>표시한 장면으로</Button>{/if}
		<div class="flex flex-wrap justify-end gap-1">
			{#if pointing && (blocked || !view.savedTag || failure)}
				<CopyPictureText reference={[view.workspace ?? '라이브', view.deck.id, view.segment?.id, ...pinParts(draft.caption ?? target, name)].join(' · ')}
					text={outgoing} focus={marks.length ? { canvas: view.deck.canvas, marks } : undefined} />
			{/if}
			{#if draft.area && draft.region}<Button class={touch} size="sm" variant="ghost" disabled={!!sending || uncertain} onclick={draft.adjustArea}>영역 조정</Button>{/if}
			<Button class={touch} size="sm" variant="ghost" disabled={sending === 'posting'} onclick={cancel}>취소</Button>
			<Button class={touch} size="sm" type="submit" disabled={!!blocked || !draft.text.trim() || picking || !!sending || uncertain}>{sending ? '남기는 중…' : failure ? '다시 시도' : '남기기'}</Button>
		</div>
	</form>
</div>
