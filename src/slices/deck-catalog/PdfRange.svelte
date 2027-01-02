<script lang="ts">
	import { onMount } from 'svelte';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { pageExample, parsePages, readOutline, type PdfOutline } from './pdf-range.client.ts';

	let { url, chosen, clear }: { url: string; chosen?: readonly string[]; clear(): void } = $props();
	let run = $state('');
	let outline = $state.raw<PdfOutline>();
	let runs = $state.raw<PdfOutline['runs']>([]);
	let text = $state('');
	let notice = $state('');
	let problem = $state('');
	let reading: AbortController | undefined;
	const parsed = $derived(outline && parsePages(text, outline.slides));
	const first = $derived(outline?.slides[0]?.number ?? 1);
	const error = $derived(problem || parsed?.error);
	const selected = $derived.by(() => {
		if (!outline || !parsed?.rows?.length || problem) return null;
		const { tag, generation, missing } = outline;
		const ids = new Set(parsed.rows.map(row => row.id));
		return {
			range: { tag, generation, run, ids: [...ids] },
			missing: missing.filter(row => ids.has(row.segment)),
			totals: { slide: ids.size, stop: parsed.rows.reduce((sum, row) => sum + row.stops, 0) }
		};
	});

	export function selection() { return selected; }

	/** 판이 바뀌어도 앞서 적은 번호를 다른 장에 넘기지 않는다. 남은 id만 새 번호로 바꿔 보여 준다. */
	export function refresh() {
		void load(selected?.range.ids, '덱이나 발표 구성이 바뀌었습니다. 목록과 쪽수를 다시 확인해 주세요.');
	}

	async function load(ids?: readonly string[], message = '') {
		reading?.abort();
		const mine = reading = new AbortController();
		clear();
		outline = undefined;
		notice = message;
		problem = '';
		text = '';
		try {
			const response = await fetch(url + '?' + new URLSearchParams({ run }), { signal: mine.signal });
			if (!response.ok) {
				const why = response.status === 409 ? await response.text() : '';
				if (!mine.signal.aborted) problem = why || '슬라이드를 읽지 못했습니다. 범위를 다시 지정해 주세요.';
				return;
			}
			const found = readOutline(await response.json());
			if (mine.signal.aborted) return;
			runs = found.runs;
			outline = found;
			const wanted = ids && new Set(ids);
			const rows = wanted ? found.slides.filter(row => wanted.has(row.id)) : found.slides;
			text = !wanted && rows.length > 1 ? rows[0].number + '-' + rows[rows.length - 1].number : rows.map(row => row.number).join(',');
			if (wanted && rows.length !== wanted.size) {
				problem = '고른 슬라이드가 삭제되었거나 발표에서 제외되었습니다. 남은 쪽 번호를 확인하고 다시 입력해 주세요.';
			}
		} catch {
			if (!mine.signal.aborted) problem = '슬라이드를 읽지 못했습니다. 범위를 다시 지정해 주세요.';
		}
	}
	onMount(() => {
		void load(chosen);
		return () => reading?.abort();
	});
</script>

{#if runs.length}
	<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">발표 구성
		<NativeSelect value={run} onchange={(event) => { run = event.currentTarget.value; void load(); }}>
			<option value="">전체 슬라이드</option>
			{#each runs as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
		</NativeSelect>
	</label>
{/if}
{#if notice}<p role="alert" class="text-warning">{notice}</p>{/if}
{#if outline}
	<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">쪽 번호
		<Input type="text" bind:value={text} aria-describedby="pdf-hint pdf-list" aria-invalid={!!error}
			class="h-9 tabular-nums [@media(hover:none)]:h-11" oninput={() => { clear(); problem = ''; notice = ''; }} />
	</label>
	<p id="pdf-hint" role={error ? 'alert' : undefined} class={['text-xs break-keep wrap-anywhere', error ? 'text-destructive' : 'text-muted-foreground']}>
		{#if error}{error}
		{:else if first !== 1}이 덱의 쪽 번호는 {first}번부터입니다. {pageExample(outline.slides)}처럼 적으세요.
		{:else}발표 화면의 쪽 번호를 {pageExample(outline.slides)}처럼 적으세요.{/if}
	</p>
	<div id="pdf-list" aria-live="polite" class="grid max-h-[8.125rem] gap-1 overflow-y-auto text-xs sm:max-h-[11.125rem]">
		{#if !parsed?.rows}<p class="font-medium">출력할 수 있는 슬라이드</p>{/if}
		{#each parsed?.rows ?? outline.slides as row (row.id)}
			<p class="flex gap-2"><span class="min-w-6 shrink-0 text-right font-medium tabular-nums">{row.number}</span><span class="wrap-anywhere">{row.title}</span></p>
		{/each}
	</div>
{:else if problem}
	<p role="alert" class="text-destructive">{problem}</p>
{:else}
	<p role="status">슬라이드를 읽고 있습니다.</p>
{/if}
