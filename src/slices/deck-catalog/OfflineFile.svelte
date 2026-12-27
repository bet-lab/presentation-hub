<!--
	라이브 덱의 파일을 받는 창. 열 때마다 HTML 이 골라져 있고, 다른 형식은 고른 동안만 쓴다. HTML 과 ZIP 은 허브가 저장할 때마다 구워 둔
	파일을 내려받고, PDF 는 받을 때 만든다. 발표자 노트를 넣을지 고르고, 파일 이름을 바꾸는 창으로 넘어갈 수 있다. 열어 둔 동안 판정이
	바뀌면 글과 단추가 따라간다.
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { deckName, type DeckBakeJson, type DeckListJson } from './list.wire.ts';

	let { decks, urls, rename }: {
		decks: DeckListJson['decks'];
		urls: {
			/** 구워 둔 파일을 내려주는 주소. ?format=zip 을 붙이면 ZIP 이고, ?notes=off 를 붙이면 발표자 노트를 뺀다 */
			baked(id: string): string;
			/** PDF 를 만들어 내려주는 주소. 쪽을 가르는 단위를 JSON 으로 보낸다 */
			pdf(id: string): string;
		};
		/** 파일 이름을 바꾸는 창을 연다. 쓸 수 있을 때만 있다 */
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
	} = $props();

	type Format = 'html' | 'pdf' | 'zip';
	/** HTML 말고 고를 수 있는 형식과 쓰는 때. 차례대로 보이고 첫째가 먼저 골라진다 */
	const OTHERS = [
		['pdf', '제출하거나 인쇄할 때 씁니다. 1분쯤 걸립니다.'],
		['zip', '영상이 많은 덱을 발표할 때 씁니다.']
	] as const satisfies readonly (readonly [Format, string])[];

	let id = $state<string | null>(null);
	let open = $state(false);
	let format = $state<Format>('html');
	let notes = $state(true);
	/** PDF 를 슬라이드마다가 아니라 멈추는 화면마다 한 쪽으로 만든다 */
	let steps = $state(false);
	let opener: HTMLElement | undefined;
	/** 열 때는 받을 수 없었다. 파일이 준비돼 글이 짧아져도 「받기」가 옮겨 가지 않게 글의 자리를 둔다 */
	let waited = $state(false);
	/** 만들고 있는 PDF. 창을 닫으면 끊는다 */
	let making = $state.raw<AbortController>();
	let problem = $state('');
	const deck = $derived(decks.find((one) => one.id === id));

	const WAITS = {
		checking: '파일을 만들고 검사하는 중입니다. 끝나면 여기에서 받을 수 있습니다.',
		failed: '검사에 실패해 받을 수 있는 파일이 없습니다. 덱을 고쳐 저장하면 파일을 다시 만듭니다.',
		empty: '슬라이드가 없어 만든 파일이 없습니다. 슬라이드를 넣고 저장하면 파일을 만듭니다.'
	} satisfies Partial<Record<DeckBakeJson['state'], string>>;
	const made = $derived(deck?.bake?.state);
	const wait = $derived(made === 'ready' || made === 'placeholder' ? null : made === undefined ? '덱이 목록에 없습니다.' : WAITS[made]);
	/** PDF 는 구워 둔 파일을 쓰지 않는다. 굽는 중이거나 검사에 실패한 덱도 만들어 본다 */
	const blocked = $derived(format === 'pdf' ? made === undefined || made === 'empty' : wait !== null);
	const status = $derived.by(() => {
		if (format === 'pdf') return blocked ? wait : '';
		return wait ?? (made === 'placeholder' ? '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.' : waited ? '파일이 준비됐습니다.' : '');
	});
	/** PDF 를 고른 동안의 설명. 만드는 동안에는 같은 줄에서 바뀌어 단추가 옮겨 가지 않는다 */
	const pages = $derived(making ? 'PDF를 만드는 중입니다. 창을 닫으면 그만둡니다.'
		: steps ? '하나씩 나타나는 화면도 모두 들어갑니다. 노트는 빠집니다.' : '슬라이드마다 마지막 화면 한 쪽입니다. 노트는 빠집니다.');
	const query = $derived(new URLSearchParams([...(format === 'zip' ? [['format', 'zip']] : []), ...(notes ? [] : [['notes', 'off']])]).toString());

	export function show(target: string, trigger: HTMLElement) {
		id = target;
		opener = trigger;
		waited = wait !== null;
		format = 'html';
		notes = true;
		steps = false;
		problem = '';
		open = true;
	}

	/** 창을 여닫는다. 닫으면 만들던 PDF 를 그만둔다 */
	function toggle(next: boolean) {
		if (!next) making?.abort();
		open = next;
	}
	onDestroy(() => making?.abort());

	/** 창 하나를 닫고 다른 창을 연다. 닫은 창이 초점을 되돌리지 않게 여는 단추를 넘긴다. */
	function change() {
		if (!deck?.tag || !rename || !opener) return;
		const trigger = opener;
		opener = undefined;
		toggle(false);
		rename(deck.id, deckName(deck), deck.tag, trigger);
	}

	/** PDF 를 만들어 받는다. 만드는 동안 창을 열어 두고, 다 받으면 닫는다 */
	async function print() {
		if (id === null || making) return;
		const file = `${id}.pdf`;
		const mine = making = new AbortController();
		problem = '';
		try {
			const response = await fetch(urls.pdf(id), {
				method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pages: steps ? 'stop' : 'slide' }), signal: mine.signal
			});
			if (!response.ok) {
				problem = response.headers.get('content-type')?.startsWith('text/plain') ? await response.text() : 'PDF를 받지 못했습니다. 잠시 뒤 다시 받아 주세요.';
				return;
			}
			const url = URL.createObjectURL(await response.blob());
			Object.assign(document.createElement('a'), { href: url, download: file }).click();
			// 브라우저가 내려받기를 시작할 틈을 준 뒤에 놓는다
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
			toggle(false);
		} catch {
			if (!mine.signal.aborted) problem = '허브와 연결이 끊겨 PDF를 받지 못했습니다. 다시 받아 주세요.';
		} finally {
			making = undefined;
		}
	}
</script>

<Dialog.Root bind:open={() => open, toggle}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>오프라인 파일 받기</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{#if deck}
					「{deckName(deck)}」 덱 전체를 담은 {format.toUpperCase()} 파일입니다. {format === 'html' ? '인터넷 없이 브라우저로 열어 발표할 수 있습니다.' : ''}
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		<fieldset class="grid min-w-0 gap-2" disabled={making !== undefined}>
			<legend class="sr-only">받을 파일</legend>
			<div class="flex min-w-0 items-center gap-2">
				<span class="shrink-0 text-muted-foreground">파일 이름</span>
				<span class="min-w-0 flex-1 truncate font-mono" title="{id}.{format}" data-testid="offline-name">{id}.{format}</span>
				{#if deck?.tag && rename}<Button variant="outline" size="sm" class="[@media(hover:none)]:h-11" onclick={change}>이름 바꾸기</Button>{/if}
			</div>
			<div>
				<label class="flex min-h-8 items-center gap-2 [@media(hover:none)]:min-h-11">
					<input type="checkbox" bind:checked={() => format !== 'html', (on) => { format = on ? OTHERS[0][0] : 'html'; problem = ''; }} />다른 형식으로 받기
				</label>
				{#if format !== 'html'}
					<div role="radiogroup" aria-label="파일 형식" class="grid pl-5">
						{#each OTHERS as [other, use] (other)}
							<label class="flex min-h-8 items-start gap-2 py-1.5 [@media(hover:none)]:min-h-11 [@media(hover:none)]:py-3">
								<input type="radio" name="offline-format" class="mt-[3px] shrink-0" bind:group={format} value={other} onchange={() => { problem = ''; }} />
								<span class="w-11 shrink-0 font-medium">{other.toUpperCase()}</span>
								<span class="min-w-0 text-muted-foreground">{use}</span>
							</label>
						{/each}
					</div>
				{/if}
			</div>
			{#if format === 'pdf'}
				<div>
					<label class="flex min-h-8 items-center gap-2 [@media(hover:none)]:min-h-11">
						<input type="checkbox" bind:checked={steps} aria-describedby="offline-pages" />멈추는 화면마다 한 쪽
					</label>
					<p id="offline-pages" aria-live="polite" class="text-muted-foreground">{pages}</p>
				</div>
			{:else}
				<div>
					<label class="flex min-h-8 items-center gap-2 [@media(hover:none)]:min-h-11">
						<input type="checkbox" bind:checked={notes} aria-describedby="offline-notes" />발표자 노트 포함
					</label>
					<p id="offline-notes" class="text-muted-foreground">{notes ? '파일을 받은 사람이 노트를 읽을 수 있습니다.' : '노트를 뺀 파일을 받습니다. 허브의 덱에는 노트가 그대로 있습니다.'}</p>
				</div>
			{/if}
		</fieldset>
		<p role="status" class={[problem ? 'text-destructive' : 'text-muted-foreground', waited ? 'min-h-[2lh]' : 'empty:hidden']}
			data-testid="offline-state">{problem || status}</p>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => toggle(false)}>취소</Button>
			{#if id === null || blocked}
				<Button disabled>받기</Button>
			{:else if format === 'pdf'}
				<Button disabled={making !== undefined} onclick={print}>받기</Button>
			{:else}
				<Button href={urls.baked(id) + (query && `?${query}`)} download="{id}.{format}" onclick={() => toggle(false)}>받기</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
