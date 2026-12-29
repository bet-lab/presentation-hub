<!-- 돌려보낸 뒤 붙여 넣을 글과, 적은 글이나 빠지는 컴포넌트를 확인하고 합치는 창 -->
<script lang="ts">
	import Copy from '@lucide/svelte/icons/copy';
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { reviewScope } from './review-scope.svelte.ts';
	import type { ReviewView } from './review-view.svelte.ts';
	const { Scope } = reviewScope();

	let { view, name, copy, refocus, focusRetry, asking = $bindable() }: {
		view: ReviewView; name: string; copy: (text: string) => void;
		/** 돌려보내는 단추는 보내고 나면 사라진다. 늘 있는 단추로 초점을 옮긴다. */
		refocus: () => void;
		focusRetry: () => void;
		asking: boolean;
	} = $props();
	const warning = $derived(view.review.warning);
	let warningHeading = $state<HTMLElement | null>(null);
	const TALL = '[@media(hover:none)]:h-11';

	/** 창을 닫은 뒤에야 거절을 알 수 있다. 기다리는 사이 다른 곳으로 옮긴 초점은 그대로 둔다. */
	async function confirmMissing(token: string) {
		await view.land(token);
		if (!view.review.stale && !view.review.failure) return;
		await tick();
		if (document.activeElement === document.body) focusRetry();
	}
</script>

<Dialog.Root bind:open={() => !!view.sent, (open) => { if (!open) view.closeSent(); }}>
	<Dialog.Content class="gap-3 p-5 sm:max-w-lg" onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(refocus); }}>
		<Dialog.Header class="text-left">
			<Dialog.Title class="text-base font-semibold">고칠 점을 요청으로 남겼습니다.</Dialog.Title>
			<Dialog.Description class="text-sm break-keep">아래 글을 에이전트 대화에 붙여 넣으면 요청을 읽고 이어서 고칩니다.</Dialog.Description>
		</Dialog.Header>
		<!-- 긴 글은 키보드로도 내려 읽을 수 있어야 한다 -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre class="max-h-60 overflow-y-auto rounded-md bg-muted p-3 font-sans text-xs whitespace-pre-wrap wrap-anywhere" tabindex="0" data-ask>{view.sent}</pre>
		<Dialog.Footer class="flex-row justify-end gap-2">
			<Button size="lg" variant="outline" class={TALL} href={resolve('/(hub)/w/[name]/requests', { name })}>요청 목록 열기</Button>
			<Button size="lg" class={TALL} onclick={() => copy(view.sent)}><Copy />글 복사</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
<Dialog.Root bind:open={() => !!warning, (open) => { if (!open) view.cancelWarning(); }}>
	<!-- 합치기를 누른 Enter가 반복돼도 경고를 넘기지 않도록 제목에서 시작한다. -->
	<Dialog.Content class="max-h-[90dvh] gap-3 overflow-y-auto p-5 sm:max-w-md"
		onCloseAutoFocus={(event) => {
			if (!view.review.failure && !view.review.stale && !view.review.changes?.blocks.length) return;
			event.preventDefault();
			void tick().then(focusRetry);
		}}
		onOpenAutoFocus={(event) => { event.preventDefault(); warningHeading?.focus(); }}>
		<Dialog.Header class="text-left">
			<Dialog.Title bind:ref={warningHeading} tabindex={-1} class="text-base font-semibold outline-none">컴포넌트가 빠집니다</Dialog.Title>
			<Dialog.Description class="text-sm leading-relaxed break-keep whitespace-pre-line wrap-anywhere">{warning?.message}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer class="flex-row justify-end gap-2">
			<Button size="lg" class={TALL} onclick={() => view.cancelWarning()}>취소</Button>
			<Button size="lg" variant="outline" class={TALL} disabled={!view.approvable} onclick={() => { if (warning) void confirmMissing(warning.token); }}>그래도 합치기</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
<Dialog.Root bind:open={asking}>
	<Dialog.Content class="max-h-[90dvh] gap-3 overflow-y-auto p-5 sm:max-w-lg">
		<Dialog.Header class="text-left">
			<Dialog.Title class="text-base font-semibold">{view.pending ? '고칠 점을 보내지 않고 합칠까요?' : '라이브에 합치기'}</Dialog.Title>
			<Dialog.Description class="text-sm break-keep wrap-anywhere">
				「{name}」 실험의 변경을 모두 반영할까요? {#if view.pending}적어 둔 고칠 점 {view.pending}개는 사라집니다.{/if}
			</Dialog.Description>
		</Dialog.Header>
		{#if view.review.changes}<Scope changes={view.review.changes} display="confirm" />{/if}
		{#if !view.approvable || view.review.failure}<p role="alert">지금은 합칠 수 없습니다. 취소한 뒤 변경을 다시 확인하세요.</p>{/if}
		<Dialog.Footer class="flex-row flex-wrap justify-end gap-2">
			<Button size="lg" variant="outline" class={TALL} onclick={() => { asking = false; }}>취소</Button>
			<Button size="lg" class={TALL} disabled={!view.approvable || !!view.review.failure} onclick={() => { asking = false; void view.land(); }}>실험 전체 합치기</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
