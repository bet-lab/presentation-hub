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
	import { createRequestClient, type KeepDrafts, type RequestState } from './request.client.ts';

	let { workspace, scene, using, keepDrafts }: {
		workspace: string | null; scene: { id: string; name: string };
		/** 이 슬라이드를 쓰는 덱. 목록을 기다리는 동안은 undefined, 받지 못했으면 null. */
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
	const drafts = new SvelteMap<string, string>();
	const text = $derived(drafts.get(scene.id) ?? '');
	const client = untrack(() => createRequestClient({
		workspace, base: resolve('/').slice(0, -1), publish: (next) => { listing = next; }
	}));
	onDestroy(() => client.dispose());
	untrack(() => keepDrafts)({
		// 외부 변경이 풀려도 알림이 없으므로, 창이 열려 있는 동안 풀릴 때까지 확인한다.
		get held() { return open && listing?.held === true; },
		get drafting() { return [...drafts.values()].some((value) => !!value.trim()); },
		refresh: () => client.refresh()
	});

	const matches = $derived(using?.filter(({ name, id }) =>
		(name + ' ' + id).toLowerCase().includes(filter.trim().toLowerCase())) ?? []);
	const reading = $derived(!listing || listing.loading);
	const block = $derived(reading ? '' : listing?.error ??
		(listing?.writable ? '' : listing?.held ? '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.' : '읽기 전용이라 요청을 남길 수 없습니다.'));
	const ready = $derived(!reading && !block && !sending && !!text.trim());

	function read() {
		error = '';
		void client.refresh();
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (single || !ready) return;
		const { id, name } = scene;
		sending = true;
		error = '';
		const result = await client.create({ deck: null, target: { scene: id }, text });
		sending = false;
		if (!result.ok) {
			error = result.message;
			return;
		}
		drafts.delete(id);
		open = false;
		const url = home + '/requests?' + new URLSearchParams({ request: result.request.id, deck: '' }).toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- home includes the configured base and workspace.
		showResult(`「${name}」 슬라이드에 요청을 남겼습니다.`, { action: { label: '요청 보기', run: () => void goto(url) } });
	}
</script>

<Dialog.Root bind:open={() => open, (value) => { if (!sending) { open = value; if (value) { single = false; filter = ''; void read(); } } }}>
	<Dialog.Trigger bind:ref={start} class={[buttonVariants({ variant: 'outline' }), '[@media(hover:none)]:min-h-11']} data-scene-request>이 슬라이드 고쳐 줘</Dialog.Trigger>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
		onOpenAutoFocus={(event) => { event.preventDefault(); field?.focus(); }}
		onCloseAutoFocus={(event) => { event.preventDefault(); start?.focus(); }}>
		<Dialog.Header>
			<Dialog.Title>이 슬라이드 고쳐 줘</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">{single ? '한 덱의 한 장' : '공용 슬라이드'} · {scene.name}</Dialog.Description>
		</Dialog.Header>
		<div role="group" aria-label="수정 범위" class="flex gap-2">
			<Button variant={single ? 'outline' : 'secondary'} aria-pressed={!single} disabled={sending} onclick={() => single = false}>공용 슬라이드</Button>
			<Button variant={single ? 'secondary' : 'outline'} aria-pressed={single} disabled={sending} onclick={() => single = true}>한 덱의 한 장</Button>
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
					<p role="status">{using === undefined ? '덱 목록을 읽는 중' : using?.length ? '검색 결과가 없습니다.' : using ? '아직 이 슬라이드를 쓰는 덱이 없습니다.' : '덱 목록을 불러오지 못했습니다.'}</p>
				{/each}
			</div>
			<Dialog.Close class={buttonVariants({ variant: 'outline' })}>닫기</Dialog.Close>
		{:else}
			<form class="grid gap-4" onsubmit={send}>
				<p class="text-sm">공용 슬라이드를 수정하면 이 슬라이드를 쓰는 모든 덱에 반영됩니다.
					특정 덱만 고치려면 ‘한 덱의 한 장’을 선택하세요.
				</p>
				{#if using?.length}
					<details class="min-w-0 text-xs">
						<summary class="cursor-pointer">사용 중인 덱 {using.length}개</summary>
						<ul class="mt-2 max-h-32 overflow-y-auto text-muted-foreground">
							{#each using as item (item.id)}<li class="wrap-anywhere">{item.name}</li>{/each}
						</ul>
					</details>
				{/if}
				<div class="grid gap-1.5">
					<Label for={uid + '-text'}>요청 글</Label>
					<Textarea id={uid + '-text'} class="max-h-48" bind:ref={field} readonly={sending}
						bind:value={() => text, (value) => { drafts.set(scene.id, value); }} />
				</div>
				{#if error || block}
					<p role="alert" class="wrap-anywhere text-destructive">{error || block}
						{#if !error && listing?.error}<Button variant="outline" class="ml-1" onclick={read}>다시 불러오기</Button>{/if}
					</p>
				{/if}
				<Dialog.Footer>
					<Dialog.Close class={buttonVariants({ variant: 'outline' })} disabled={sending}>취소</Dialog.Close>
					<Button type="submit" class="transition-none" disabled={!ready}>{sending ? '저장 중' : '요청 남기기'}</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
