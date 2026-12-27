<!--
	덱의 지금 모습에 이름을 붙여 최종본으로 보관하는 창. 편집 화면, 버전 고르기 화면, 덱 카드의 메뉴가 연다. 보관을 마치면 보관한 첫 화면과
	함께 발표와 내려받기를 보인다. 닫거나 화면을 떠나면 기다리던 답을 버리고, 이미 요청을 보냈으면 보관됐을 수 있다고 알린다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import { onDestroy, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import FinalPicture from './FinalPicture.svelte';
	import { keepFinal, loadFinals, type Kept } from './final-requests.client.ts';
	import { lengthText, madeText, sizeText, todayName } from './final-text.client.ts';
	import type { FinalRow } from './final.wire.ts';
	import { DeckQuery, QUERY_VIEW } from './list-view.values.ts';

	/**
	 * tag 는 보관할 판의 태그이고, 보관을 누를 때마다 묻는다. 편집 화면은 미룬 저장을 마친 뒤에 답하고, 저장하지 못했으면 null 이다.
	 * 보관할 판이 없으면 그 까닭을 준다
	 */
	type Target = { id: string; title: string; tag(signal: AbortSignal): Promise<string | { message: string } | null> };

	const SHOWN = 3;
	const STOPPED = '보관을 멈췄습니다. 그 전에 저장됐으면 최종본 목록에 있습니다.';
	const uid = $props.id();
	let open = $state(false);
	let target = $state.raw<Target | null>(null);
	let name = $state('');
	/** 이 덱의 최종본. 읽지 못했으면 null 이고, 보관은 할 수 있다 */
	let others = $state.raw<FinalRow[] | null>(null);
	let step = $state<'saving' | 'checking' | null>(null);
	let problem = $state.raw<Extract<Kept, { state: 'refused' | 'failed' }> | null>(null);
	let kept = $state.raw<FinalRow | null>(null);
	let heading = $state<HTMLElement | null>(null);
	/** 까닭을 알고도 보관하겠다고 하면 보관할 수 있는 구운 파일. 그사이 다시 구워졌으면 서버가 새 까닭으로 다시 묻는다 */
	const forced = $derived(problem?.state === 'refused' ? problem.sha256 : undefined);
	let composing = false;
	/** 보낸 보관 요청의 답을 아직 받지 못했다 */
	let sent = false;
	let now = $state(0);
	let opener: HTMLElement | undefined;
	let size = $state<number | null>(null);
	let life = new AbortController();

	export function show(next: Target, trigger: HTMLElement) {
		if (open) return;
		life.abort();
		life = new AbortController();
		const { signal } = life;
		opener = trigger;
		size = null;
		void fetch(resolve('/decks/[id]/offline', { id: next.id }), { method: 'HEAD', signal, cache: 'no-store' })
			.then((response) => {
				const length = Number(response.headers.get('content-length'));
				if (!signal.aborted && response.ok && length > 0) size = length;
			}).catch(() => undefined);
		target = next;
		others = problem = kept = step = null;
		now = Date.now();
		const first = todayName(now, []);
		name = first;
		open = true;
		void loadFinals(resolve('/finals.json'), signal).then((list) => {
			if (signal.aborted || !list) return;
			others = list.finals.filter(({ deck }) => deck.id === next.id);
			if (name === first) name = todayName(now, others.map((final) => final.name));
		});
	}

	async function keep(anyway: string | undefined) {
		if (!target || step || !name.trim()) return;
		const { signal } = life;
		const { id: deck, tag } = target;
		step = 'saving';
		const etag = await tag(signal);
		if (signal.aborted) return;
		sent = typeof etag === 'string';
		const result: Kept = typeof etag !== 'string' ? {
			state: 'failed', message: etag?.message ?? '저장하지 못한 변경이 있어 보관하지 않았습니다.'
		} : await keepFinal({
			url: resolve('/api/finals'), deck, etag, name: name.trim(), anyway, signal, checking: () => { step = 'checking'; }
		});
		if (signal.aborted) return;
		sent = false;
		step = null;
		if (result.state === 'kept') {
			kept = result.final;
			clearFailure(STOPPED);
			// 누른 단추가 사라진다. 초점을 창 밖으로 흘리지 않고 결과를 읽게 한다.
			await tick();
			heading?.focus();
		} else problem = result;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!composing) void keep(forced);
	}

	/** 끊은 요청도 서버가 이미 저장했을 수 있다. 다시 보내지 않고 목록에서 확인하게 한다. */
	function stop() {
		life.abort();
		if (sent) showFailure(STOPPED, () => void goto(resolve('/(hub)/(live)/decks/finals')), '최종본 목록');
		sent = false;
	}

	function close(value: boolean) {
		if (value) return;
		stop();
		step = null;
		open = false;
	}

	onDestroy(stop);
</script>

<Dialog.Root {open} onOpenChange={close}>
	<!-- 이 덱의 최종본은 창이 열린 뒤에 온다. -->
	<Dialog.Content closable={false} class="{Dialog.STEADY} overflow-y-auto sm:max-w-md"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		{#if kept}
			<Dialog.Header>
				<Dialog.Title bind:ref={heading} tabindex={-1} class="outline-none">최종본으로 보관했습니다</Dialog.Title>
				<Dialog.Description class="break-keep">덱을 고치거나 버전을 삭제해도 이 최종본은 그대로입니다.</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-2" data-final-kept={kept.id}>
				<FinalPicture final={kept} />
				<p class="truncate text-sm font-semibold" title={kept.name}>{kept.name}</p>
				<p class="text-muted-foreground tabular-nums">{lengthText(kept)} · {sizeText(kept.size)}</p>
			</div>
			<Dialog.Footer>
				<Button variant="ghost" class="sm:mr-auto" href={resolve('/(hub)/(live)/decks/finals')}>최종본 목록</Button>
				<Button variant="outline" onclick={() => close(false)}>닫기</Button>
				<Button variant="outline" href={resolve('/finals/[id]?download', { id: kept.id })} download>내려받기</Button>
				<Button href={resolve('/finals/[id]', { id: kept.id })} target="_blank" rel="external noopener" aria-label="{kept.name} 발표 (새 탭)">발표</Button>
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>최종본으로 보관</Dialog.Title>
				<Dialog.Description class="break-keep wrap-anywhere">
					「{target?.title.trim() || target?.id}」 덱의 지금 모습을 따로 남깁니다. 나중에 덱을 고치거나 버전을 삭제해도 바뀌지 않습니다. 오프라인 파일 검사가 끝나야 보관할 수 있고 파일 한도는 64 MiB입니다.
				</Dialog.Description>
			</Dialog.Header>
			<form class="grid gap-4" onsubmit={submit} oncompositionstart={() => { composing = true; }} oncompositionend={() => { composing = false; }}>
				<div class="grid gap-1.5">
					<Label for={uid + '-name'}>이름</Label>
					<Input id={uid + '-name'} bind:value={name} disabled={step !== null} maxlength={60} autocomplete="off" required
						onfocus={(event: FocusEvent & { currentTarget: HTMLInputElement }) => event.currentTarget.select()} />
				</div>
				{#if problem}
					<!-- 다시 보관하는 동안에는 글만 감춘다. 자리까지 걷으면 아래의 「취소」가 올라간다. -->
					<div role="alert" class={['flex items-start gap-1.5 text-destructive', step && 'invisible']}>
						<CircleAlertIcon class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
						<p class="min-w-0 break-keep wrap-anywhere">{problem.message}</p>
					</div>
				{/if}
				<Dialog.Footer>
					{#if step}
						<!-- 단추와 같은 줄에 둔다. 위에 끼우면 「취소」가 밀려 누르던 자리에서 벗어난다. -->
						<p role="status" class="flex items-center gap-1.5 break-keep sm:mr-auto">
							<LoaderCircleIcon class="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
							{step === 'saving' ? '보관하는 중입니다.' : '마지막으로 고친 모습을 검사한 뒤 보관합니다.'}
						</p>
					{/if}
					<Button variant="outline" onclick={() => close(false)}>취소</Button>
					<Button type="submit" class="{forced ? 'min-w-22' : 'min-w-14'} transition-none" disabled={step !== null || !name.trim()}>{step ? '보관 중' : forced ? '그대로 보관' : '보관'}</Button>
				</Dialog.Footer>
			</form>
			<!-- 파일 크기가 늦게 와도 누르던 보관·취소 단추가 밀리지 않게 한다. -->
			{#if size !== null}
				<p class="text-sm text-muted-foreground">현재 준비된 파일 · {sizeText(size)}
					{#if size > 64 * 1024 * 1024} · 한도를 초과했습니다. 덱 목록의 ‘내보내기’에서 HTML이나 ZIP으로 받으세요.{/if}
				</p>
			{/if}
			{#if others?.length}
				<section class="grid gap-2 border-t pt-3" aria-label="이 덱의 최종본">
					<div class="flex items-baseline justify-between gap-2">
						<h3 class="font-semibold">이 덱의 최종본</h3>
						{#if others.length > SHOWN}
							<a class="rounded-xs text-2xs underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
								href={resolve(`/(hub)/(live)/decks/finals?${new URLSearchParams({ [QUERY_VIEW]: DeckQuery.ofDeck(target?.id ?? '') })}`)}>모두 보기</a>
						{/if}
					</div>
					<ul class="grid gap-2">
						{#each others.slice(0, SHOWN) as final (final.id)}
							<li class="flex min-w-0 items-center gap-2.5" data-final-row={final.id}>
								<div class="w-20 shrink-0"><FinalPicture {final} /></div>
								<div class="min-w-0 grow">
									<p class="truncate font-medium" title={final.name}>{final.name}</p>
									<p class="truncate text-2xs text-muted-foreground tabular-nums">{madeText(final.made, now)}</p>
								</div>
								<Button variant="outline" size="sm" class="shrink-0 [@media(hover:none)]:h-11" href={resolve('/finals/[id]', { id: final.id })}
									target="_blank" rel="external noopener" aria-label="{final.name} 발표 (새 탭)">발표</Button>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
