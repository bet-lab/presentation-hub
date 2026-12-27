<!--
	라이브 덱의 HTML 파일을 받는 창. 허브가 저장할 때마다 구워 둔 파일을 내려받을 뿐 새로 만들지 않는다. 발표자 노트를 넣을지 고르고, 파일
	이름을 바꾸는 창으로 넘어갈 수 있다. 열어 둔 동안 판정이 바뀌면 글과 단추가 따라간다.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { deckName, type DeckBakeJson, type DeckListJson } from './list.wire.ts';

	let { decks, offlineUrl, rename }: {
		decks: DeckListJson['decks'];
		/** 파일을 내려주는 주소. ?notes=off 를 붙이면 발표자 노트를 뺀다 */
		offlineUrl(id: string): string;
		/** 파일 이름을 바꾸는 창을 연다. 쓸 수 있을 때만 있다 */
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
	} = $props();

	let id = $state<string | null>(null);
	let open = $state(false);
	let notes = $state(true);
	let opener: HTMLElement | undefined;
	/** 열 때는 받을 수 없었다. 파일이 준비돼 글이 짧아져도 「받기」가 옮겨 가지 않게 글의 자리를 둔다 */
	let waited = $state(false);
	const deck = $derived(decks.find((one) => one.id === id));

	const WAITS = {
		checking: '파일을 만들고 검사하는 중입니다. 끝나면 여기에서 받을 수 있습니다.',
		failed: '검사에 실패해 받을 수 있는 파일이 없습니다. 덱을 고쳐 저장하면 파일을 다시 만듭니다.',
		empty: '슬라이드가 없어 만든 파일이 없습니다. 슬라이드를 넣고 저장하면 파일을 만듭니다.'
	} satisfies Partial<Record<DeckBakeJson['state'], string>>;
	const made = $derived(deck?.bake?.state);
	const wait = $derived(made === 'ready' || made === 'placeholder' ? null : made === undefined ? '덱이 목록에 없습니다.' : WAITS[made]);

	export function show(target: string, trigger: HTMLElement) {
		id = target;
		opener = trigger;
		waited = wait !== null;
		notes = true;
		open = true;
	}

	/** 창 하나를 닫고 다른 창을 연다. 닫은 창이 초점을 되돌리지 않게 여는 단추를 넘긴다. */
	function change() {
		if (!deck?.tag || !rename || !opener) return;
		const trigger = opener;
		opener = undefined;
		open = false;
		rename(deck.id, deckName(deck), deck.tag, trigger);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>오프라인 파일 받기</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{deck ? `「${deckName(deck)}」 덱 전체를 담은 HTML 파일입니다. 인터넷 없이 브라우저로 열어 발표할 수 있습니다.` : ''}
			</Dialog.Description>
		</Dialog.Header>
		<div class="grid gap-2">
			<div class="flex min-w-0 items-center gap-2">
				<span class="shrink-0 text-muted-foreground">파일 이름</span>
				<span class="min-w-0 flex-1 truncate font-mono" title="{id}.html" data-testid="offline-name">{id}.html</span>
				{#if deck?.tag && rename}<Button variant="outline" size="sm" class="[@media(hover:none)]:h-11" onclick={change}>이름 바꾸기</Button>{/if}
			</div>
			<label class="flex min-h-8 items-center gap-2 [@media(hover:none)]:min-h-11">
				<input type="checkbox" bind:checked={notes} aria-describedby="offline-notes" />발표자 노트 포함
			</label>
			<p id="offline-notes" class="text-muted-foreground">{notes ? '파일을 받은 사람이 노트를 읽을 수 있습니다.' : '노트를 뺀 파일을 받습니다. 허브의 덱에는 노트가 그대로 있습니다.'}</p>
			<p role="status" class={['text-muted-foreground', waited ? 'min-h-[2lh]' : 'empty:hidden']} data-testid="offline-state">{wait ??
				(made === 'placeholder' ? '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.' : waited ? '파일이 준비됐습니다.' : '')}</p>
		</div>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => { open = false; }}>취소</Button>
			{#if id !== null && wait === null}
				<Button href={offlineUrl(id) + (notes ? '' : '?notes=off')} download="{id}.html" onclick={() => { open = false; }}>받기</Button>
			{:else}
				<Button disabled>받기</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
