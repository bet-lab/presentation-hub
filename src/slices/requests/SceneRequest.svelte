<!-- 보고 있는 장면을 고쳐 달라는 요청. 창을 열 때만 목록을 읽고, 알림 연결은 늘리지 않는다. -->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { canCreateRequest, createRequestClient, type KeepDrafts, type RequestState } from './request.client.ts';
	import PictureBoard from './RequestPicture.svelte';
	import CopyPictureText from './CopyPictureText.svelte';
	import { matchingPicture, pointShortcut, reviseText, withRelated, type PictureText, type RequestPicture } from './reference-request.client.ts';

	let { workspace, scene, using, keepDrafts, picture, pause, linked, mark, related }: {
		picture?: RequestPicture; pause: () => void; linked: string | null; mark: number; related: boolean;
		workspace: string | null; scene: { id: string; name: string };
		/** 이 컴포넌트를 쓰는 덱. 목록을 기다리는 동안은 undefined, 받지 못했으면 null. */
		using: { id: string; name: string }[] | null | undefined;
		keepDrafts: KeepDrafts;
	} = $props();

	const uid = $props.id();
	const home = $derived(resolve('/').slice(0, -1) + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace)));
	let open = $state(false);
	let single = $state(false);
	let listing = $state.raw<RequestState>();
	let filter = $state('');
	let sending = $state(false);
	let error = $state('');
	let field = $state<HTMLTextAreaElement | null>(null);
	let start = $state<HTMLElement | null>(null);
	/** 장면마다 쓰던 글을 따로 둔다. 창을 닫거나 다른 장면을 보고 와도 남는다. */
	const drafts = new SvelteMap<string, PictureText>();
	const draft = $derived<PictureText>(drafts.get(scene.id) ?? { text: '' });
	const stale = $derived(!!draft.focus && !matchingPicture(draft.focus, picture?.basis));
	let pointing = $state(false);
	let waiting = $state(false);
	let composing = $state(false);
	let point = $state<HTMLButtonElement | null>(null);
	let title = $state<HTMLElement | null>(null);
	let original = $state<{ id: string; scene: string }>();
	const source = $derived(related && original?.scene === scene.id && original.id === linked ? original.id : null);
	let returnTo: HTMLElement | null = null;
	let viewing = $state.raw<PictureText>();
	const enlarged = $derived(!single && (pointing || !!draft.focus || !!viewing));
	const text = $derived(draft.text);
	const outgoing = $derived(source ? withRelated(text, source) : text);
	const client = untrack(() => createRequestClient({
		workspace, base: resolve('/').slice(0, -1), publish: (next) => { listing = next; }
	}));
	onDestroy(() => client.dispose());
	untrack(() => keepDrafts)({
		// 외부 변경이 풀려도 알림이 없으므로, 창이 열려 있는 동안 풀릴 때까지 확인한다.
		get held() { return open && listing?.held === true; },
		get drafting() { return [...drafts.values()].some((value) => !!value.text.trim()); },
		refresh: () => client.refresh()
	});

	const matches = $derived(using?.filter(({ name, id }) =>
		(name + ' ' + id).toLowerCase().includes(filter.trim().toLowerCase())) ?? []);
	const reading = $derived(!listing || listing.loading);
	const block = $derived(reading ? '' : listing?.error ??
		(canCreateRequest(listing) ? '' : listing?.held ? '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.' : '읽기 전용이라 요청을 남길 수 없습니다.'));
	const ready = $derived(!reading && !block && !sending && !waiting && !composing && !stale && !viewing && !!text.trim());

	/** 요청을 연 자리에서 멈추고, 창을 닫으면 그 단추에 초점을 돌려준다. */
	function begin(show: boolean, saved?: PictureText) {
		pause();
		returnTo = show ? point : start;
		viewing = saved;
		single = false;
		filter = '';
		pointing = show;
		open = true;
		read();
	}

	/** 현재 화면의 장면만 R로 선택한다. */
	function shortcut(event: KeyboardEvent) {
		if (!open && picture && pointShortcut(event)) {
			event.preventDefault();
			begin(true);
		}
	}

	/** 링크 대상이 현재 장면과 같은 공용 요청인지 확인하고, 번호를 읽거나 새 글을 연다. */
	let opened = '';
	$effect(() => {
		const id = linked;
		if (!id || (!related && !mark)) return;
		const key = JSON.stringify([id, mark, related]);
		if (key === opened) return;
		const selected = scene.id;
		let active = true;
		void client.read({ deck: null, id }).then((result) => {
			if (!active || open || !result.ok || !('scene' in result.request.target) || result.request.target.scene !== selected) return;
			opened = key;
			const { focus } = result.request.target;
			if (related) {
				original = { scene: selected, id };
				begin(!!picture);
			} else if (focus?.marks.some((m) => m.n === mark)) begin(true, { text: result.request.text, focus });
		});
		return () => { active = false; };
	});

	function read() {
		error = '';
		void client.refresh();
	}

	/** 편집기로 넘어가는 단일 덱 경로는 공용 요청을 만들지 않는다. */
	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (single || !ready) return;
		const { id, name } = scene;
		sending = true;
		error = '';
		const result = await client.create({ deck: null, target: { scene: id, ...(draft.focus && { focus: draft.focus }) }, text: outgoing });
		sending = false;
		if (!result.ok) {
			error = result.message;
			return;
		}
		drafts.delete(id);
		original = undefined;
		open = false;
		const url = home + '/requests?' + new URLSearchParams({ request: result.request.id, deck: '' }).toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- home includes the configured base and workspace.
		showResult(`「${name}」 컴포넌트에 요청을 남겼습니다.`, { action: { label: '요청 보기', run: () => void goto(url) } });
	}
</script>

<svelte:window onkeydown={shortcut} />

{#snippet fields()}
	<div class="grid min-w-0 gap-3">
		<div class="grid gap-1.5">
			<Label for={uid + '-text'}>요청 글</Label>
			<Textarea id={uid + '-text'} class="max-h-48" bind:ref={field}
				oncompositionstart={() => composing = true} oncompositionend={() => composing = false} readonly={sending}
				bind:value={() => text, (value) => drafts.set(scene.id, reviseText(draft.focus, value))} />
		</div>
		{#if source}<p class="text-xs wrap-anywhere text-muted-foreground">관련 요청 · {source}</p>{/if}
		{#if error || block}
			<p role="alert" class="wrap-anywhere text-destructive">{error || block}
				{#if !error && listing?.error}<Button variant="outline" class="ml-1" onclick={read}>다시 불러오기</Button>{/if}
			</p>
		{/if}
		<Dialog.Footer class="flex-row flex-wrap justify-end">
			<Dialog.Close class={[buttonVariants({ variant: 'outline' }), '[@media(hover:none)]:min-w-11']} disabled={sending}>취소</Dialog.Close>
			{#if block && !waiting}<CopyPictureText reference={'scene:' + scene.id} {workspace} text={outgoing} focus={draft.focus} />{/if}
			<Button type="submit" class="transition-none" disabled={!ready}>{sending ? '저장 중' : waiting ? '대상 확인 중' : '요청 남기기'}</Button>
		</Dialog.Footer>
	</div>
{/snippet}

<div class="flex flex-wrap gap-1">
	{#if picture}
		<Button variant="outline" class="[@media(hover:none)]:min-h-11" data-point-request bind:ref={point} aria-keyshortcuts="R" onclick={() => begin(true)}>가리켜 적기</Button>
	{/if}
	<Dialog.Root bind:open={() => open, (value) => { if (!sending) { if (value) begin(false); else open = false; } }}>
		<Dialog.Trigger bind:ref={start} class={[buttonVariants({ variant: 'outline' }), '[@media(hover:none)]:min-h-11']} data-scene-request>이 컴포넌트 고쳐 줘</Dialog.Trigger>
		<Dialog.Content closable={false} class={['max-h-[94dvh] overflow-y-auto', enlarged ? 'sm:max-w-6xl' : 'sm:max-w-md']}
			onEscapeKeydown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
			onOpenAutoFocus={(event) => { event.preventDefault(); (!enlarged || (!viewing && matchMedia('(hover: hover)').matches) ? field : title)?.focus({ preventScroll: true }); }}
			onCloseAutoFocus={(event) => { event.preventDefault(); (returnTo ?? start)?.focus(); }}>
			<Dialog.Header>
				<Dialog.Title bind:ref={title} tabindex={-1}>이 컴포넌트 고쳐 줘</Dialog.Title>
				<Dialog.Description class="wrap-anywhere">{single ? '한 덱의 한 장' : '공용 컴포넌트'} · {scene.name}</Dialog.Description>
			</Dialog.Header>
			{#if viewing}
				<PictureBoard {picture} draft={viewing} change={() => {}} input={null} saving={false} viewing={mark}>
					<p class="whitespace-pre-wrap wrap-anywhere">{viewing.text}</p>
					<Dialog.Close class={buttonVariants({ variant: 'outline' })}>닫기</Dialog.Close>
				</PictureBoard>
			{:else}
				<div role="group" aria-label="수정 범위" class="flex gap-2">
					<Button variant={single ? 'outline' : 'secondary'} aria-pressed={!single} disabled={sending} onclick={() => single = false}>공용 컴포넌트</Button>
					<Button variant={single ? 'secondary' : 'outline'} aria-pressed={single} disabled={sending || waiting} onclick={() => single = true}>한 덱의 한 장</Button>
				</div>
				{#if single}
					<p class="text-sm">덱을 열고 바꿀 한 장을 고른 뒤 그 위치에 요청을 남기세요.</p>
					{#if using?.length}
						<input class="h-9 rounded-md border bg-background px-3 text-sm" type="search" aria-label="사용 중인 덱 검색" placeholder="제목이나 ID로 검색" bind:value={filter} />
					{/if}
					<div class="grid max-h-[40dvh] min-w-0 gap-1 overflow-y-auto">
						{#each matches as item (item.id)}
							<Button variant="outline" class="h-auto min-w-0 justify-start whitespace-normal break-all" href={workspace === null ? resolve('/(hub)/(live)/decks/[id]/edit', { id: item.id })
								: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace, id: item.id })}>{item.name} 편집 열기</Button>
						{:else}
							<p role="status">{using === undefined ? '덱 목록을 읽는 중' : using?.length ? '검색 결과가 없습니다.' : using ? '아직 이 컴포넌트를 쓰는 덱이 없습니다.' : '덱 목록을 불러오지 못했습니다.'}</p>
						{/each}
					</div>
					<Dialog.Close class={buttonVariants({ variant: 'outline' })}>닫기</Dialog.Close>
				{:else}
					<form class="grid gap-3" onsubmit={send}>
						<p class="text-sm">이 컴포넌트를 쓰는 모든 덱에 반영됩니다.</p>
						{#if using?.length}
							<details class="min-w-0 text-xs">
								<summary class="cursor-pointer [@media(hover:none)]:min-h-11 [@media(hover:none)]:content-center">사용 중인 덱 {using.length}개</summary>
								<ul class="mt-2 max-h-32 overflow-y-auto text-muted-foreground">
									{#each using as item (item.id)}<li class="wrap-anywhere">{item.name}</li>{/each}
								</ul>
							</details>
						{/if}
						{#if enlarged}
							<PictureBoard {picture} {draft} change={(value) => drafts.set(scene.id, value)} input={field} saving={sending} {composing} {waiting} onpending={(value) => waiting = value} children={fields} />
						{:else}
							{#if picture}
								<Button variant="outline" disabled={sending} onclick={() => pointing = true}>가리켜 적기</Button>
							{/if}
							{@render fields()}
						{/if}
					</form>
				{/if}
			{/if}
		</Dialog.Content>
	</Dialog.Root>
</div>
