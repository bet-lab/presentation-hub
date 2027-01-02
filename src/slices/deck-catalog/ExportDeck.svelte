<!--
	덱을 파일로 내보내는 창. 라이브와 실험이 함께 쓴다. 열 때마다 HTML 이 골라져 있고, 다른 형식은 고른 동안만 쓴다. 라이브 전체의 HTML과 ZIP은
	허브가 저장할 때마다 구워 둔 파일을 내려받는다. 발표 구성과 PDF, 실험의 파일은 받을 때 만든다. 발표자 노트를 넣을지 고르고, 파일 이름을 바꾸는 창으로
	넘어갈 수 있다. 열어 둔 동안 판정이 바뀌면 글과 단추가 따라간다.
-->
<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import PdfPaper from './PdfPaper.svelte';
	import { defaultHandout, handoutGrid } from './handout.wire.ts';
	import { defaultScript, scriptSheets } from './script.wire.ts';
	import PdfRange from './PdfRange.svelte';
	import { getRecentRun } from './recent-run.svelte.ts';
	import { deckName, readPdfMissing, type DeckBakeJson, type DeckListJson } from './list.wire.ts';

	let { decks, generation, urls, rename, workspace, onClose }: {
		onClose?(): void;
		workspace?: string;
		decks: DeckListJson['decks'];
		generation?: DeckListJson['generation'];
		urls: {
			/** 구워 둔 파일을 내려주는 주소. ?format=zip 을 붙이면 ZIP 이고, ?notes=off 를 붙이면 발표자 노트를 뺀다. 굽지 않는 실험에는 없다 */
			baked?(id: string): string;
			/** 파일을 만들어 내려주는 주소. 형식과, 쪽을 가르는 단위나 발표자 노트를 넣을지를 JSON 으로 보낸다 */
			made(id: string): string;
		};
		/** 파일 이름을 바꾸는 창을 연다. 쓸 수 있을 때만 있다 */
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
	} = $props();

	const DEFAULT_NOTES = false;
	const recentRun = getRecentRun();
	const formats = ['html', 'pdf', 'zip'] as const;
	type Format = typeof formats[number];
	const modes = [
		{ value: 'slide', title: '슬라이드별 PDF', detail: '인쇄·제출용 · 슬라이드마다 마지막 모습만 담습니다.' },
		{ value: 'stop', title: '멈춤점별 PDF', detail: '발표·복습용 · 첫 화면부터 멈춤점마다 한 쪽씩 담습니다.' },
		{ value: 'handout', title: '유인물 PDF', detail: '청중 배포용 · 한 쪽에 여러 장을 담습니다.' },
		{ value: 'script', title: '대본 PDF', detail: '발표자용 · 슬라이드와 노트를 함께 담습니다.' }
	] as const;

	let id = $state<string | null>(null);
	let open = $state(false);
	let format = $state<Format>('html');
	let notes = $state<boolean>(DEFAULT_NOTES);
	let run = $state('');
	let remembered = $state(false);
	let pages = $state<typeof modes[number]['value']>('slide');
	let settings = $state(defaultHandout());
	const handout = $derived(format === 'pdf' && pages === 'handout');
	let scriptSettings = $state(defaultScript());
	const script = $derived(format === 'pdf' && pages === 'script');
	const filename = $derived(id + (script ? '-script' : '') + '.' + format);
	let opener: HTMLElement | undefined;
	let restore: (() => void) | undefined;
	let chosen = $state.raw<readonly string[]>();
	let limited = $state(false);
	let panel = $state<ReturnType<typeof PdfRange>>();
	const ranging = $derived(format === 'pdf' && limited);
	const selection = $derived(panel?.selection());
	let previous: string | undefined;
	/** 열 때는 받을 수 없었다. 파일이 준비돼 글이 짧아져도 「받기」가 옮겨 가지 않게 글의 자리를 둔다 */
	let waited = $state(false);
	/** 만들고 있는 파일. 창을 닫으면 끊는다 */
	let making = $state.raw<AbortController>();
	let problem = $state('');
	const deck = $derived(decks.find((one) => one.id === id));
	const version = $derived(deck?.tag + '/' + generation);

	// 전체 덱은 굽기 알림을 따라간다. 직접 고른 구성과 범위는 409에서 원래 선택을 대조한다.
	$effect(() => {
		if (!open || ranging || run || previous === version) return;
		previous = version;
		untrack(() => panel?.refresh());
	});
	/** 창은 모든 덱이 함께 쓴다. 같은 목록의 덱마다 이전 쪽수를 숨기고, 새 목록의 객체에는 이어 가지 않는다. */
	const outdated = new WeakSet<DeckListJson['decks'][number]>();
	let stale = $derived(!!deck && outdated.has(deck));
	let reported = $state.raw<ReturnType<typeof readPdfMissing>>();
	const grid = $derived(handoutGrid(selection?.totals.slide ?? 0, settings.perPage, settings.ruled));
	const scriptRows = $derived(selection?.rows.filter(row => scriptSettings.notes === 'all' || row.lines) ?? []);
	const rows = $derived(script ? scriptRows : selection?.rows ?? []);
	const totals = $derived(!selection || (!run && !ranging && stale) ? undefined : {
		...selection.totals, handout: grid.sheets, script: scriptSheets(scriptRows, scriptSettings.paper)
	});
	const summary = $derived(selection && [
		selection.name, '슬라이드 ' + rows.length + '장', !ranging && selection.excluded ? selection.excluded + '장 제외' : '',
		format === 'pdf' && totals ? (script ? '용지 약 ' : handout ? '용지 ' : 'PDF ') + totals[pages] + '쪽' : '',
		script || (format !== 'pdf' && notes) ? '노트 포함' : '노트 없음'
	].filter(Boolean).join(' · '));
	const missing = $derived.by(() => {
		const warnings = run || ranging ? selection?.missing ?? [] : (stale ? reported : null) ?? deck?.missing ?? [];
		if (!script || scriptSettings.notes === 'all') return warnings;
		const ids = new Set(rows.map(row => row.id));
		return warnings.filter(row => ids.has(row.segment));
	});

	const WAITS = {
		checking: '파일을 만들고 검사하는 중입니다. 끝나면 여기에서 받을 수 있습니다.',
		failed: '검사에 실패해 받을 수 있는 파일이 없습니다. 덱을 고쳐 저장하면 파일을 다시 만듭니다.',
		empty: '슬라이드가 없어 만든 파일이 없습니다. 슬라이드를 넣고 저장하면 파일을 만듭니다.'
	} satisfies Partial<Record<DeckBakeJson['state'], string>>;
	const bake = $derived(deck?.bake?.state);
	const position = (segment: string, beat: number) => new URLSearchParams({ segment, beat: String(beat) });
	const older = $derived(format === 'pdf' ? [] : deck?.bake?.places?.filter(({ reason, segment }) => reason === 'migration' && (!run || selection?.rows.some(row => row.id === segment))) ?? []);
	/** 저장할 때 구워 둔 파일을 받는다. 아니면 받을 때 만든다 */
	const kept = $derived(!run && urls.baked !== undefined && format !== 'pdf');
	const wait = $derived.by(() => {
		if (!deck) return '덱이 목록에 없습니다. 창을 닫고 덱 목록을 확인해 주세요.';
		if (deck.excluded && !deck.segmentCount) return '모든 슬라이드가 제외되어 내보낼 수 없습니다. 편집기에서 슬라이드를 다시 포함하세요.';
		if (script && selection && !rows.length) return '노트가 있는 슬라이드가 없습니다. 노트 범위나 슬라이드 범위를 바꿔 주세요.';
		if (older.length) return '다음 슬라이드를 열어 새 판으로 옮긴 뒤 다시 내보내세요.';
		if (run && format !== 'pdf' && missing.length) return '컴포넌트가 없는 슬라이드가 있습니다. 편집기에서 확인하거나 다른 발표 구성을 고르세요.';
		if (kept && format === 'html' && deck.bake?.html === 'too-large' && (bake === 'ready' || bake === 'placeholder')) {
			return '파일이 커서 HTML 크기 한도를 넘었습니다. ZIP을 선택하면 받을 수 있습니다.';
		}
		if (kept) return bake === 'ready' || bake === 'placeholder' ? null : WAITS[bake ?? 'checking'];
		return deck.segmentCount === 0 || bake === 'empty' ? WAITS.empty : null;
	});
	const status = $derived(wait ?? (!kept ? '' : bake === 'placeholder' ? '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.' : waited ? '파일이 준비됐습니다.' : ''));
	/** 형식마다 있는 선택의 설명. 만드는 동안에는 같은 줄에서 바뀌어 단추가 옮겨 가지 않는다 */
	const about = $derived.by(() => {
		if (making) return kept ? '받을 파일을 확인하고 있습니다.' : '파일을 만드는 중입니다. 창을 닫으면 그만둡니다.';
		if (format !== 'pdf') return notes ? '파일을 받은 사람이 노트를 읽을 수 있습니다.' : '노트를 뺀 파일을 받습니다. 원본에는 노트가 남습니다.';
		return '파일 생성에 1분쯤 걸립니다. PDF에서는 링크를 눌러 이동할 수 없습니다.';
	});
	const query = $derived(new URLSearchParams({
		...(format === 'zip' && { format: 'zip' }), ...(!notes && { notes: 'off' }),
		...(selection && { tag: selection.choice.tag, generation: selection.choice.generation })
	}).toString());

	function changeFormat(next: Format) {
		if (next !== 'pdf' && pages === 'script') {
			pages = 'slide';
			scriptSettings = defaultScript();
		}
		problem = '';
		// 저장한 구성은 알림만으로 바꾸지 않는다. 형식을 바꿔 범위를 벗어나면 새 판을 보여 준다.
		if (run && next !== 'pdf' && previous !== version) {
			previous = version;
			panel?.refresh();
		}
	}

	export function show(target: string, trigger: HTMLElement | (() => void), ids?: readonly string[]) {
		id = target;
		reported = undefined;
		opener = typeof trigger === 'function' ? undefined : trigger;
		restore = typeof trigger === 'function' ? trigger : undefined;
		chosen = ids;
		limited = !!ids;
		format = 'html';
		notes = DEFAULT_NOTES;
		const address = new URLSearchParams(location.search).get('run');
		run = ids ? '' : address ?? recentRun(target, workspace);
		remembered = !!run && address === null;
		pages = 'slide';
		settings = defaultHandout();
		scriptSettings = defaultScript();
		previous = version;
		waited = wait !== null;
		problem = '';
		open = true;
	}

	/** 창을 여닫는다. 닫으면 만들던 파일을 그만둔다 */
	function toggle(next: boolean) {
		if (!next) {
			making?.abort();
			making = undefined;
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

	/** 구운 파일은 판만 확인하고 큰 파일의 전송은 브라우저에 맡긴다. */
	async function checkFile(event: MouseEvent) {
		event.preventDefault();
		if (making || !kept || !selection || !(event.currentTarget instanceof HTMLAnchorElement)) return;
		const { href, download } = event.currentTarget;
		const checked = selection;
		const mine = making = new AbortController();
		problem = '';
		try {
			const response = await fetch(href, { method: 'HEAD', cache: 'no-store', signal: mine.signal });
			if (mine.signal.aborted || selection !== checked) return;
			if (response.status === 412) {
				panel?.refresh();
				return;
			}
			if (response.status === 409) {
				// 받을 수 없는 까닭은 본문에 있다. HEAD 답에는 본문이 없어 한 번 더 묻고, 그사이 준비된 파일은 여기서 읽지 않는다.
				const asked = await fetch(href, { cache: 'no-store', signal: mine.signal });
				const reason = asked.status === 409 ? await asked.text() : void asked.body?.cancel();
				if (mine.signal.aborted) return;
				panel?.confirm();
				problem = reason || '파일이 준비됐습니다. 다시 받아 주세요.';
				return;
			}
			if (!response.ok || wait) {
				problem = '파일을 받을 수 없습니다. 덱 목록에서 상태를 확인해 주세요.';
				return;
			}
			Object.assign(document.createElement('a'), { href, download }).click();
			toggle(false);
		} catch {
			if (!mine.signal.aborted) problem = '허브와 연결이 끊겨 파일을 받지 못했습니다. 다시 받아 주세요.';
		} finally {
			if (making === mine) making = undefined;
		}
	}

	/** 파일을 만들어 받는다. 만드는 동안 창을 열어 두고, 다 받으면 닫는다 */
	async function make() {
		if (id === null || making || !selection || kept) return;
		const file = filename;
		const mine = making = new AbortController();
		problem = '';
		try {
			const response = await fetch(urls.made(id), {
				method: 'POST', headers: { 'content-type': 'application/json' }, signal: mine.signal,
				body: JSON.stringify(format === 'pdf'
					? { format, pages: script ? scriptSettings : handout ? settings : pages, missing, ...(selection.range ? { range: selection.range } : { selection: selection.choice }) }
					: { format, notes, selection: selection.choice })
			});
			if (!response.ok) {
				const type = response.headers.get('content-type');
				if (response.status === 409 && type?.startsWith('application/json')) {
					const reply: unknown = await response.json().catch(() => null);
					if (mine.signal.aborted) return;
					if (ranging || run || (reply && typeof reply === 'object' && 'changed' in reply)) {
						panel?.refresh();
						return;
					}
					const found = readPdfMissing(reply);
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
			if (making === mine) making = undefined;
		}
	}
</script>

<!-- 휴대폰에서 두 줄이 되는 글은 처음부터 두 줄 자리를 둔다. 쪽 수가 들어오거나 파일을 만드는 동안에도 단추가 제자리에 있다 -->
{#snippet explained()}
	<p id="export-about" aria-live="polite" class={['text-pretty text-muted-foreground', (format === 'pdf' || !notes) && 'max-sm:min-h-[2lh]']}>{about}</p>
{/snippet}

<Dialog.Root bind:open={() => open, toggle}>
	<Dialog.Content closable={false} class={['overflow-y-auto sm:max-w-md', format === 'pdf' ? 'max-h-[calc(100dvh-2rem)] [@media(max-height:800px)]:gap-2' : 'max-h-[90dvh]']}
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => restore ? restore() : opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>내보내기</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{#if deck}
					{deckName(deck)}{chosen ? ' · 저장된 덱을 내보냅니다.' : ''}
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		<fieldset class={['grid min-w-0', ranging || handout || script ? 'gap-2 sm:gap-3' : 'gap-4', format === 'pdf' && '[@media(max-height:800px)]:gap-2']} disabled={making !== undefined}>
			<legend class="sr-only">받을 파일</legend>
			<div class="flex min-w-0 items-center gap-2">
				<span class="shrink-0 font-semibold">파일 이름</span>
				<span class="min-w-0 flex-1 truncate font-mono" title={filename} data-testid="export-name">{filename}</span>
				{#if deck?.tag && rename}<Button variant="outline" size="sm" class="[@media(hover:none)]:h-11" onclick={change}>이름 바꾸기</Button>{/if}
			</div>
			<div role="radiogroup" aria-label="파일 형식" class="grid grid-cols-3 gap-2">
				{#each formats as option (option)}
					<label class="flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-md border font-medium hover:bg-muted has-checked:border-selected has-checked:bg-selected/10 has-focus-visible:ring-2 has-focus-visible:ring-ring [@media(hover:none)]:min-h-11">
						<input type="radio" name="export-format" class="accent-selected" bind:group={format} value={option} onchange={() => changeFormat(option)} />
						{option.toUpperCase()}
					</label>
				{/each}
			</div>
			{#if id && open && deck?.segmentCount}
				<PdfRange bind:this={panel} url={urls.made(id)} bind:run bind:limited pdf={format === 'pdf'} {chosen} {remembered} clear={() => { problem = ''; }} />
			{/if}
			{#if format === 'pdf'}
				<div class="grid gap-2">
					<div role="radiogroup" aria-label="PDF 출력 방식" class="grid gap-2">
						{#each modes as mode (mode.value)}
							<label class="grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 rounded-md border p-3 hover:bg-muted max-sm:p-2 has-checked:border-selected has-checked:bg-selected/5 has-focus-visible:ring-2 has-focus-visible:ring-ring">
								<input type="radio" name="pdf-pages" class="accent-selected" bind:group={pages} value={mode.value}
									aria-label={mode.title} aria-describedby="pdf-{mode.value}-detail pdf-{mode.value}-total" onchange={() => {
										if (mode.value !== 'script') scriptSettings = defaultScript();
										problem = '';
									}} />
								<span class="font-semibold">{mode.title}</span>
								<span id="pdf-{mode.value}-total" class="font-medium tabular-nums" aria-live="polite">{totals?.[mode.value] !== undefined ? (mode.value === 'script' ? '약 ' : '') + totals[mode.value] + '쪽' : ''}</span>
								<span id="pdf-{mode.value}-detail" class="col-span-2 col-start-2 text-xs text-muted-foreground">
									{#if mode.value === 'handout' && handout}
										{grid.columns}열 {grid.rows}행 · {settings.ruled ? '오른쪽에 필기할 줄을 넣습니다.' : '필기 여백 없이 인쇄합니다.'}
									{:else}{mode.detail}{/if}
								</span>
							</label>
						{/each}
					</div>
					{#if script}
						<PdfPaper bind:options={scriptSettings} clear={() => { problem = ''; }} />
					{:else if handout}
						<PdfPaper bind:options={settings} clear={() => { problem = ''; }} />
					{/if}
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
			{#if selection}
				<details class="min-w-0 rounded-md bg-muted px-3 text-xs">
					<summary class="cursor-pointer py-2 font-medium wrap-anywhere tabular-nums [@media(hover:none)]:py-3"
						aria-label="슬라이드 순서 확인, {summary}"><span aria-live="polite">{summary}</span></summary>
					<div id="pdf-list" class="grid max-h-[8.125rem] gap-1 overflow-y-auto pb-2 sm:max-h-[11.125rem]">
						{#each rows as row (row.id)}
							<p class="flex gap-2"><span class="min-w-6 shrink-0 text-right font-medium tabular-nums">{row.number}</span><span class="wrap-anywhere">{row.title}</span></p>
						{/each}
						{#if selection.excluded}
							<span class="text-muted-foreground">제외한 슬라이드 {selection.excluded}장은 넣지 않습니다.</span>
						{/if}
					</div>
				</details>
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
		<Dialog.Footer class={format === 'pdf' ? 'max-sm:flex-row max-sm:[&>*]:flex-1 [@media(hover:none)]:[&>*]:min-w-11' : undefined}>
			<Button variant="outline" onclick={() => toggle(false)}>취소</Button>
			{#if id === null || wait !== null || !selection}
				<Button disabled>받기</Button>
			{:else if kept && urls.baked}
				<Button href={urls.baked(id) + (query && `?${query}`)} download="{id}.{format}" disabled={making !== undefined} onclick={checkFile}>받기</Button>
			{:else}
				<Button disabled={making !== undefined} onclick={make}>받기</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
