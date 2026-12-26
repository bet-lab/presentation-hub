<!--
	라이브 덱의 HTML 파일을 받는 창. 허브가 저장할 때마다 구워 둔 파일을 내려받을 뿐 새로 만들지 않는다. 파일에는 발표자 노트가 들어
	있어 받기 전에 알린다. 열어 둔 동안 판정이 바뀌면 글과 단추가 따라간다.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { deckName, type DeckBakeJson, type DeckListJson } from './list.wire.ts';

	let { decks, offlineUrl }: {
		decks: DeckListJson['decks'];
		/** 파일을 내려주는 주소 */
		offlineUrl(id: string): string;
	} = $props();

	let id = $state<string | null>(null);
	let open = $state(false);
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
		open = true;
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
			<p>발표자 노트도 파일에 함께 들어갑니다. 파일을 받은 사람이 노트를 읽을 수 있습니다.</p>
			<p role="status" class={['text-muted-foreground', waited ? 'min-h-[2lh]' : 'empty:hidden']} data-testid="offline-state">{wait ??
				(made === 'placeholder' ? '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.' : waited ? '파일이 준비됐습니다.' : '')}</p>
		</div>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => { open = false; }}>취소</Button>
			{#if id !== null && wait === null}
				<Button href={offlineUrl(id)} download="{id}.html" onclick={() => { open = false; }}>받기</Button>
			{:else}
				<Button disabled>받기</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
