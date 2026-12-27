<script lang="ts">
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { onDestroy, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { deckName, type DeckBakeJson, type DeckListJson } from './list.wire.ts';

	let { decks, offlineUrl, workspace }: {
		decks: DeckListJson['decks'];
		/** 파일을 내려주는 주소 */
		offlineUrl?: (id: string) => string;
		workspace?: string;
	} = $props();

	let id = $state<string | null>(null);
	let open = $state(false);
	let opener: HTMLElement | undefined;
	/** 열 때는 받을 수 없었다. 파일이 준비돼 글이 짧아져도 「받기」가 옮겨 가지 않게 글의 자리를 둔다 */
	let waited = $state(false);
	const deck = $derived(decks.find((one) => one.id === id));

	let format = $state('pdf');
	let pages = $state('slide');
	let folder = $state('');
	let stops = $state<number | null>(null);
	$effect(() => {
		stops = null;
		if (!open || !deck) return;
		const controller = new AbortController();
		const prefix = resolve('/').slice(0, -1) + (workspace ? '/w/' + encodeURIComponent(workspace) : '');
		void fetch(prefix + '/decks/' + encodeURIComponent(deck.id) + '/stops', { signal: controller.signal })
			.then((response) => response.ok ? response.json() : null)
			.then((value) => {
				if (!controller.signal.aborted && Number.isSafeInteger(value?.stops)) stops = value.stops;
			}).catch(() => undefined);
		return () => controller.abort();
	});
	const direct = $derived(format !== 'pdf' && !!offlineUrl);
	let active = $state<AbortController>();
	let problem = $state('');
	onDestroy(() => active?.abort());
	function change(value: boolean) {
		if (!value) {
			active?.abort();
			active = undefined;
		}
		open = value;
	}

	async function download() {
		if (!id || active) return;
		const controller = active = new AbortController();
		const file = id + '.' + format;
		problem = '';
		try {
			const base = resolve('/').slice(0, -1) + (workspace ? '/w/' + encodeURIComponent(workspace) : '');
			const response = await fetch(base + '/decks/' + encodeURIComponent(id) + '/export?' + new URLSearchParams({ format, pages }), {
				method: 'POST', headers: { 'x-hub-export': '1', 'content-type': 'application/json' }, signal: controller.signal
			});
			if (!response.ok || !response.headers.get('content-disposition')?.startsWith('attachment')) {
				problem = response.headers.get('content-type')?.startsWith('text/plain')
					? await response.text() : '다운로드할 수 없습니다. 잠시 후 다시 시도하세요.';
				return;
			}
			const blob = await response.blob();
			if (controller.signal.aborted) return;
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = file;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
			open = false;
		} catch {
			if (!controller.signal.aborted) problem = '다운로드에 실패했습니다. 허브 연결을 확인하세요.';
		} finally {
			if (active === controller) active = undefined;
		}
	}

	const command = $derived.by(() => {
		if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id) || !folder.trim().startsWith('/') || /[\r\n]/.test(folder)) return '';
		const path = folder.trim().replace(/\/+$/, '') + (workspace ? '.workspaces/' + workspace : '');
		const content = "'" + path.replaceAll("'", "'\\''") + "'";
		const task = format === 'pdf' ? 'pdf' : 'bake';
		const flags = format === 'zip' ? ' --mode folder' : format === 'pdf' && pages === 'slide' ? ' --pages slide' : '';
		return 'pnpm ' + task + ' ' + id + ' --content ' + content + flags + ' --out ~/Desktop/' + id + '.' + format;
	});
	async function copy() {
		try {
			await navigator.clipboard.writeText(command);
			showResult('명령을 복사했습니다. 허브 폴더의 터미널에서 실행하세요.');
		} catch {
			showFailure('명령을 복사하지 못했습니다.', () => void copy(), '다시 복사');
		}
	}

	const WAITS = {
		checking: '파일을 만들고 검사하는 중입니다. 끝나면 여기에서 받을 수 있습니다.',
		failed: '검사에 실패해 받을 수 있는 파일이 없습니다. 덱을 고쳐 저장하면 파일을 다시 만듭니다.',
		empty: '슬라이드가 없어 만든 파일이 없습니다. 슬라이드를 넣고 저장하면 파일을 만듭니다.'
	} satisfies Partial<Record<DeckBakeJson['state'], string>>;
	const made = $derived(deck?.bake?.state);
	const wait = $derived(made === 'ready' || made === 'placeholder' ? null : made === undefined ? '덱이 목록에 없습니다.' : WAITS[made]);

	export function show(target: string, trigger: HTMLElement) {
		id = target;
		problem = '';
		format = 'pdf';
		pages = 'slide';
		opener = trigger;
		waited = wait !== null;
		open = true;
	}
</script>

<Dialog.Root bind:open={() => open, change}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>내보내기</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{deck ? `「${deckName(deck)}」 · ${deck.segmentCount}장` : ''}
			</Dialog.Description>
		</Dialog.Header>
		<div class="grid gap-2">
			<label>형식
				<select class="w-full rounded-md border bg-background p-2" disabled={!!active} bind:value={format} onchange={() => problem = ''}>
					<option value="pdf">외부 배포용 PDF · 노트 제외</option>
					<option value="html">발표용 HTML · 노트 포함</option>
					<option value="zip">발표용 ZIP · 노트 포함</option>
				</select>
			</label>
			{#if format === 'pdf'}
				<label>페이지 구성
					<select class="w-full rounded-md border bg-background p-2" disabled={!!active} bind:value={pages}>
						<option value="slide">슬라이드당 마지막 화면 · {deck?.segmentCount}쪽</option>
						<option value="stop">멈춤 화면마다 한 쪽{stops !== null ? ' · ' + stops + '쪽' : ''}</option>
					</select>
				</label>
			{:else}
			<p>발표자 노트도 파일에 함께 들어갑니다. 파일을 받은 사람이 노트를 읽을 수 있습니다.</p>
			{/if}
			{#if !direct}
				{#if active}<p role="status">파일을 만드는 중입니다. 준비되면 다운로드합니다.</p>{/if}
				{#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
				<details>
				<summary class="cursor-pointer text-xs text-muted-foreground">터미널에서 만들기</summary>
				<label>라이브 내용 폴더
					<input class="w-full rounded-md border bg-background p-2" placeholder="/Users/me/my-decks" bind:value={folder} />
				</label>
				<p class="text-xs text-muted-foreground">허브 컴퓨터의 절대 경로를 입력하고 허브 폴더에서 명령을 실행하세요. {workspace ? '실험 경로는 자동으로 붙습니다.' : ''}</p>
				{#if command}<code class="break-all rounded-md bg-muted p-2 text-xs">{command}</code>{/if}
				<Button variant="outline" disabled={!command || !deck?.segmentCount} onclick={copy}>명령 복사</Button>
				</details>
			{:else}
			<p role="status" class={['text-muted-foreground', waited ? 'min-h-[2lh]' : 'empty:hidden']} data-testid="offline-state">{wait ??
				(made === 'placeholder' ? '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.' : waited ? '파일이 준비됐습니다.' : '')}</p>
			{/if}
		</div>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => change(false)}>취소</Button>
			{#if !direct}
				<Button disabled={!!active || !deck?.segmentCount} onclick={download}>{active ? '만드는 중' : format.toUpperCase() + ' 받기'}</Button>
			{:else if id !== null && wait === null && offlineUrl}
				<Button href={offlineUrl(id) + (format === 'zip' ? '?format=zip' : '')} download="{id}.{format}" onclick={() => { open = false; }}>받기</Button>
			{:else}
				<Button disabled>받기</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
