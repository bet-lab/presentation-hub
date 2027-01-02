<!--
	덱을 파일로 내보내는 창. 라이브와 실험이 함께 쓴다. 열 때마다 HTML 이 골라져 있고, 다른 형식은 고른 동안만 쓴다. 라이브의 HTML 과 ZIP 은
	허브가 저장할 때마다 구워 둔 파일을 내려받는다. PDF 와 실험의 파일은 받을 때 만든다. 발표자 노트를 넣을지 고르고, 파일 이름을 바꾸는 창으로
	넘어갈 수 있다. 열어 둔 동안 판정이 바뀌면 글과 단추가 따라간다.
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import PdfRange from './PdfRange.svelte';
	import { deckName, readPdfMissing, type DeckBakeJson, type DeckListJson } from './list.wire.ts';

	let { decks, urls, rename, workspace, onClose }: {
		onClose?(): void;
		workspace?: string;
		decks: DeckListJson['decks'];
		urls: {
			/** 구워 둔 파일을 내려주는 주소. ?format=zip 을 붙이면 ZIP 이고, ?notes=off 를 붙이면 발표자 노트를 뺀다. 굽지 않는 실험에는 없다 */
			baked?(id: string): string;
			/** 파일을 만들어 내려주는 주소. 형식과, 쪽을 가르는 단위나 발표자 노트를 넣을지를 JSON 으로 보낸다 */
			made(id: string): string;
			/** 덱의 장면 수를 알려주는 주소 */
			stops(id: string): string;
		};
		/** 파일 이름을 바꾸는 창을 연다. 쓸 수 있을 때만 있다 */
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
	} = $props();

	const formats = ['html', 'pdf', 'zip'] as const;
	type Format = typeof formats[number];
	const modes = [
		{ value: 'slide', title: '슬라이드별 PDF', detail: '인쇄·제출용 · 슬라이드마다 마지막 모습만 한 쪽에 담습니다.' },
		{ value: 'stop', title: '멈춤점별 PDF', detail: '발표·복습용 · 첫 화면부터 멈춤점마다 한 쪽씩 담습니다.' }
	] as const;

	let id = $state<string | null>(null);
	let open = $state(false);
	let format = $state<Format>('html');
	let notes = $state(true);
	let pages = $state<typeof modes[number]['value']>('slide');
	let opener: HTMLElement | undefined;
	let restore: (() => void) | undefined;
	let chosen = $state.raw<readonly string[]>();
	let limited = $state(false);
	let panel = $state<ReturnType<typeof PdfRange>>();
	const ranging = $derived(format === 'pdf' && limited);
	const selection = $derived(ranging && panel ? panel.selection() : null);
	/** 열 때는 받을 수 없었다. 파일이 준비돼 글이 짧아져도 「받기」가 옮겨 가지 않게 글의 자리를 둔다 */
	let waited = $state(false);
	/** 만들고 있는 파일. 창을 닫으면 끊는다 */
	let making = $state.raw<AbortController>();
	let problem = $state('');
	/** 멈춤점별 PDF의 총 쪽수. 두 방식을 비교할 수 있게 PDF를 고를 때 읽는다 */
	let scenes = $state<number>();
	const deck = $derived(decks.find((one) => one.id === id));
	/** 창은 모든 덱이 함께 쓴다. 같은 목록의 덱마다 이전 쪽수를 숨기고, 새 목록의 객체에는 이어 가지 않는다. */
	const outdated = new WeakSet<DeckListJson['decks'][number]>();
	let stale = $derived(!!deck && outdated.has(deck));
	let reported = $state.raw<ReturnType<typeof readPdfMissing>>();
	const totals = $derived(ranging ? selection?.totals : stale ? undefined : { slide: deck?.segmentCount, stop: scenes });
	const missing = $derived(ranging ? selection?.missing ?? [] : (stale ? reported : null) ?? deck?.missing ?? []);

	const WAITS = {
		checking: '파일을 만들고 검사하는 중입니다. 끝나면 여기에서 받을 수 있습니다.',
		failed: '검사에 실패해 받을 수 있는 파일이 없습니다. 덱을 고쳐 저장하면 파일을 다시 만듭니다.',
		empty: '슬라이드가 없어 만든 파일이 없습니다. 슬라이드를 넣고 저장하면 파일을 만듭니다.'
	} satisfies Partial<Record<DeckBakeJson['state'], string>>;
	const bake = $derived(deck?.bake?.state);
	const position = (segment: string, beat: number) => new URLSearchParams({ segment, beat: String(beat) });
	const older = $derived(format === 'pdf' ? [] : deck?.bake?.places?.filter(({ reason }) => reason === 'migration') ?? []);
	/** 저장할 때 구워 둔 파일을 받는다. 아니면 받을 때 만든다 */
	const kept = $derived(urls.baked !== undefined && format !== 'pdf');
	const wait = $derived.by(() => {
		if (!deck) return '덱이 목록에 없습니다.';
		if (deck.excluded && !deck.segmentCount) return '모든 슬라이드가 제외되어 내보낼 수 없습니다.';
		if (older.length) return '다음 슬라이드를 열어 새 판으로 옮긴 뒤 다시 내보내세요.';
		if (kept && format === 'html' && deck.bake?.html === 'too-large' && (bake === 'ready' || bake === 'placeholder')) {
			return '파일이 커서 HTML 크기 한도를 넘었습니다. ZIP을 선택하면 받을 수 있습니다.';
		}
		if (kept) return bake === 'ready' || bake === 'placeholder' ? null : WAITS[bake ?? 'checking'];
		return deck.segmentCount === 0 || bake === 'empty' ? WAITS.empty : null;
	});
	const status = $derived(wait ?? (!kept ? '' : bake === 'placeholder' ? '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.' : waited ? '파일이 준비됐습니다.' : ''));
	/** 형식마다 있는 선택의 설명. 만드는 동안에는 같은 줄에서 바뀌어 단추가 옮겨 가지 않는다 */
	const about = $derived.by(() => {
		if (making) return '파일을 만드는 중입니다. 창을 닫으면 그만둡니다.';
		if (format !== 'pdf') return notes ? '파일을 받은 사람이 노트를 읽을 수 있습니다.' : '노트를 뺀 파일을 받습니다. 허브의 덱에는 노트가 그대로 있습니다.';
		return '발표자 노트는 빠집니다. 파일 생성에 1분쯤 걸립니다. PDF에서는 링크를 눌러 이동할 수 없습니다.';
	});
	const query = $derived(new URLSearchParams([...(format === 'zip' ? [['format', 'zip']] : []), ...(notes ? [] : [['notes', 'off']])]).toString());

	export function show(target: string, trigger: HTMLElement | (() => void), ids?: readonly string[]) {
		id = target;
		reported = undefined;
		opener = typeof trigger === 'function' ? undefined : trigger;
		restore = typeof trigger === 'function' ? trigger : undefined;
		chosen = ids;
		limited = !!ids;
		format = 'html';
		notes = true;
		pages = 'slide';
		waited = wait !== null;
		problem = '';
		open = true;
	}

	/** 창을 여닫는다. 닫으면 만들던 파일을 그만둔다 */
	function toggle(next: boolean) {
		if (!next) {
			making?.abort();
			onClose?.();
		}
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

	// 창을 닫거나 형식·덱이 바뀌면 앞서 읽던 것을 끊는다. 읽지 못하면 쪽수 없이도 내보낼 수 있다.
	$effect(() => {
		scenes = undefined;
		if (!open || format !== 'pdf' || !deck || stale || limited) return;
		const reading = new AbortController();
		void fetch(urls.stops(deck.id), { signal: reading.signal }).then((response) => response.ok ? response.json() : null).then((found: unknown) => {
			if (!reading.signal.aborted && found !== null && typeof found === 'object' && 'stops' in found && typeof found.stops === 'number') scenes = found.stops;
		}).catch(() => undefined);
		return () => reading.abort();
	});

	/** 파일을 만들어 받는다. 만드는 동안 창을 열어 두고, 다 받으면 닫는다 */
	async function make() {
		if (id === null || making || (ranging && !selection)) return;
		const file = `${id}.${format}`;
		const mine = making = new AbortController();
		problem = '';
		try {
			const response = await fetch(urls.made(id), {
				method: 'POST', headers: { 'content-type': 'application/json' }, signal: mine.signal,
				body: JSON.stringify(format === 'pdf' ? { format, pages, missing, range: selection?.range } : { format, notes })
			});
			if (!response.ok) {
				const type = response.headers.get('content-type');
				if (format === 'pdf' && response.status === 409 && type?.startsWith('application/json')) {
					const reply: unknown = await response.json().catch(() => null);
					if (ranging && !mine.signal.aborted) {
						panel?.refresh();
						return;
					}
					const found = readPdfMissing(reply);
					if (mine.signal.aborted) return;
					if (found) {
						// 409보다 먼저 받은 새 목록이 이미 같은 누락을 알렸다면 그 쪽수는 그대로 쓴다.
						if (deck && JSON.stringify(deck.missing) !== JSON.stringify(found)) {
							outdated.add(deck);
							stale = true;
						}
						reported = found;
						return;
					}
				}
				problem = type?.startsWith('text/plain') ? await response.text() : '파일을 받지 못했습니다. 잠시 뒤 다시 받아 주세요.';
				return;
			}
			const blob = await response.blob();
			if (mine.signal.aborted) return;
			const url = URL.createObjectURL(blob);
			Object.assign(document.createElement('a'), { href: url, download: file }).click();
			// 브라우저가 내려받기를 시작할 틈을 준 뒤에 놓는다
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
			toggle(false);
		} catch {
			if (!mine.signal.aborted) problem = '허브와 연결이 끊겨 파일을 받지 못했습니다. 다시 받아 주세요.';
		} finally {
			making = undefined;
		}
	}
</script>

<!-- 휴대폰에서 두 줄이 되는 글은 처음부터 두 줄 자리를 둔다. 쪽 수가 들어오거나 파일을 만드는 동안에도 단추가 제자리에 있다 -->
{#snippet explained()}
	<p id="export-about" aria-live="polite" class={['text-pretty text-muted-foreground', (format === 'pdf' || !notes) && 'max-sm:min-h-[2lh]']}>{about}</p>
{/snippet}

<Dialog.Root bind:open={() => open, toggle}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => restore ? restore() : opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>내보내기</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{#if deck}
					{deckName(deck)}{chosen ? ' · 저장된 덱을 내보냅니다.' : ''}
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		<fieldset class={['grid min-w-0', ranging ? 'gap-2 sm:gap-3' : 'gap-4']} disabled={making !== undefined}>
			<legend class="sr-only">받을 파일</legend>
			<div class="flex min-w-0 items-center gap-2">
				<span class="shrink-0 font-semibold">파일 이름</span>
				<span class="min-w-0 flex-1 truncate font-mono" title="{id}.{format}" data-testid="export-name">{id}.{format}</span>
				{#if deck?.tag && rename}<Button variant="outline" size="sm" class="[@media(hover:none)]:h-11" onclick={change}>이름 바꾸기</Button>{/if}
			</div>
			<div role="radiogroup" aria-label="파일 형식" class="grid grid-cols-3 gap-2">
				{#each formats as option (option)}
					<label class="flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-md border font-medium hover:bg-muted has-checked:border-selected has-checked:bg-selected/10 has-focus-visible:ring-2 has-focus-visible:ring-ring [@media(hover:none)]:min-h-11">
						<input type="radio" name="export-format" class="accent-selected" bind:group={format} value={option} onchange={() => { problem = ''; }} />
						{option.toUpperCase()}
					</label>
				{/each}
			</div>
			{#if format === 'pdf'}
				<div class="grid min-w-0 gap-1.5" data-pdf-range>
					<div class="flex items-center justify-between gap-2">
						<label class="flex min-h-7 flex-1 cursor-pointer items-center gap-2 font-medium [@media(hover:none)]:min-h-11">
							<input type="checkbox" class="accent-selected" bind:checked={limited} onchange={() => { problem = ''; }} />슬라이드 범위 지정
						</label>
						{#if selection}<span class="font-medium tabular-nums" aria-live="polite">{selection.totals.slide}장 선택</span>{/if}
					</div>
					{#if limited && id && open}
						<PdfRange bind:this={panel} url={urls.made(id)} {chosen} clear={() => { problem = ''; }} />
					{/if}
				</div>
				<div class="grid gap-2">
					<div role="radiogroup" aria-label="PDF 출력 방식" class="grid gap-2">
						{#each modes as mode (mode.value)}
							<label class="grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 rounded-md border p-3 hover:bg-muted has-checked:border-selected has-checked:bg-selected/5 has-focus-visible:ring-2 has-focus-visible:ring-ring">
								<input type="radio" name="pdf-pages" class="accent-selected" bind:group={pages} value={mode.value}
									aria-label={mode.title} aria-describedby="pdf-{mode.value}-detail pdf-{mode.value}-total" onchange={() => { problem = ''; }} />
								<span class="font-semibold">{mode.title}</span>
								<span id="pdf-{mode.value}-total" class="font-medium tabular-nums" aria-live="polite">{totals?.[mode.value] !== undefined ? totals[mode.value] + '쪽' : ''}</span>
								<span id="pdf-{mode.value}-detail" class="col-span-2 col-start-2 text-xs text-muted-foreground">{mode.detail}</span>
							</label>
						{/each}
					</div>
					{@render explained()}
					{#if missing.length}
						<div role="alert" class="mt-2 grid gap-1 rounded-md bg-muted p-3 break-keep wrap-anywhere" data-component-warning>
							<p class="font-medium">컴포넌트가 없어 PDF에 안내 상자가 나옵니다.</p>
							{#each missing as slide (slide.segment)}
								<p>{slide.number}번 · {slide.scene}</p>
							{/each}
						</div>
					{/if}
				</div>
			{:else}
				<div>
					<p class="text-muted-foreground">{format === 'html' ? '파일 하나로 인터넷 없이 브라우저에서 발표할 수 있습니다.' : '영상이 많은 덱을 압축해 받습니다. 압축을 풀고 index.html을 여세요.'}</p>
					<label class="flex min-h-8 items-center gap-2 [@media(hover:none)]:min-h-11">
						<input type="checkbox" bind:checked={notes} aria-describedby="export-about" />발표자 노트 포함
					</label>
					{@render explained()}
				</div>
			{/if}
		</fieldset>
		<p role="status" class={[problem ? 'text-destructive' : 'text-muted-foreground', waited && format !== 'pdf' ? 'min-h-[2lh]' : 'empty:hidden']}
			data-testid="export-state">{problem || status}
			{#if deck && older.length}
				{#each older as place (place.segment)}
					<a class="flex items-center font-medium text-foreground underline underline-offset-2 wrap-anywhere hover:text-selected [@media(hover:none)]:min-h-11"
						href={workspace === undefined ? resolve(`/(hub)/(live)/decks/[id]/edit?${position(place.segment, place.beat)}`, { id: deck.id })
							: resolve(`/(hub)/w/[name]/decks/[id]/edit?${position(place.segment, place.beat)}`, { name: workspace, id: deck.id })}
						onclick={() => toggle(false)}>{place.label}</a>
				{/each}
			{/if}
		</p>
		<Dialog.Footer class={ranging ? 'max-sm:flex-row max-sm:[&>*]:flex-1' : undefined}>
			<Button variant="outline" onclick={() => toggle(false)}>취소</Button>
			{#if id === null || wait !== null}
				<Button disabled>받기</Button>
			{:else if kept && urls.baked}
				<Button href={urls.baked(id) + (query && `?${query}`)} download="{id}.{format}" onclick={() => toggle(false)}>받기</Button>
			{:else}
				<Button disabled={making !== undefined || (ranging && !selection)} onclick={make}>받기</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
