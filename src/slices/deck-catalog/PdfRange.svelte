<script lang="ts">
	import { onMount } from 'svelte';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { pageExample, parsePages, readOutline, readOutlineProblem, type PdfOutline } from './pdf-range.client.ts';

	let { url, chosen, remembered, clear, run = $bindable(), pdf, limited = $bindable() }: {
		url: string; chosen?: readonly string[]; remembered: boolean; clear(): void; run: string; pdf: boolean; limited: boolean
	} = $props();
	let outline = $state.raw<PdfOutline>();
	let runs = $state.raw<PdfOutline['runs']>([]);
	let text = $state('');
	let notice = $state('');
	let problem = $state('');
	let noRuns = $state(false);
	let lost = $state(false);
	let loading = $state(true);
	let reading: AbortController | undefined;
	const ranging = $derived(pdf && limited);
	const parsed = $derived(outline && limited ? parsePages(text, outline.slides) : undefined);
	const first = $derived(outline?.slides[0]?.number ?? 1);
	const error = $derived(lost ? '고른 슬라이드가 삭제되었거나 발표에서 제외되었습니다. 남은 쪽 번호를 확인하고 다시 입력해 주세요.' : parsed?.error);
	const selected = $derived.by(() => {
		const rows = ranging ? parsed?.rows : outline?.slides;
		if (!outline || !rows?.length || problem || (ranging && lost)) return null;
		const { tag, generation, missing, excluded } = outline;
		const ids = new Set(rows.map(row => row.id));
		return {
			choice: { tag, generation, run }, rows, excluded, name: runs.find(item => item.id === run)?.name,
			range: ranging ? { tag, generation, run, ids: [...ids] } : undefined,
			missing: missing.filter(row => ids.has(row.segment)),
			totals: { slide: ids.size, stop: rows.reduce((sum, row) => sum + row.stops, 0) }
		};
	});

	export function selection() { return selected; }
	/** 바뀐 목록을 확인하고 다시 받은 뒤에는 앞 안내를 거둔다. */
	export function confirm() { notice = ''; }

	/** 판이 바뀌어도 앞서 적은 번호를 다른 장에 넘기지 않는다. 남은 id만 새 번호로 바꿔 보여 준다. */
	export function refresh() {
		const ids = limited ? parsed?.rows?.map(row => row.id) ?? [] : undefined;
		void load(ids, '덱이나 발표 구성이 바뀌었습니다. 목록과 쪽수를 다시 확인해 주세요.');
	}

	async function load(ids?: readonly string[], message = '', fromMemory = false): Promise<void> {
		reading?.abort();
		const mine = reading = new AbortController();
		clear();
		loading = true;
		outline = undefined;
		notice = message;
		problem = '';
		noRuns = false;
		lost = false;
		text = '';
		try {
			const response = await fetch(url + '?' + new URLSearchParams({ run }), { signal: mine.signal });
			const data: unknown = await response.json();
			if (mine.signal.aborted) return;
			if (response.status === 409) {
				const why = readOutlineProblem(data);
				runs = why.runs;
				// 처음 여는 순간에만 사라진 기록을 무시한다. 창에서 확인한 선택은 전체로 바꾸지 않는다.
				if (fromMemory && !runs.some(item => item.id === run)) {
					run = '';
					return load();
				}
				noRuns = !!run && !runs.length;
				problem = noRuns ? '선택한 발표 구성을 찾을 수 없습니다. 전체 슬라이드를 확인하거나 창을 닫으세요.' : why.message;
				return;
			}
			const found = readOutline(data);
			runs = found.runs;
			if (!response.ok || (run && !runs.some(item => item.id === run))) throw new Error();
			if (!found.slides.length) {
				problem = '내보낼 슬라이드가 없습니다. 슬라이드를 추가하거나 다른 발표 구성을 고르세요.';
				return;
			}
			outline = found;
			const wanted = ids && new Set(ids);
			const rows = wanted ? found.slides.filter(row => wanted.has(row.id)) : found.slides;
			text = !wanted && rows.length > 1 ? rows[0].number + '-' + rows[rows.length - 1].number : rows.map(row => row.number).join(',');
			lost = !!wanted && rows.length !== wanted.size;
		} catch {
			if (!mine.signal.aborted) problem = '슬라이드를 읽지 못했습니다. 내보내기 창을 다시 열어 주세요.';
		} finally {
			if (!mine.signal.aborted) loading = false;
		}
	}
	onMount(() => {
		void load(run ? undefined : chosen, '', remembered);
		return () => reading?.abort();
	});
</script>

{#if runs.length}
	<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">발표 구성
		<NativeSelect value={run} onchange={(event) => { run = event.currentTarget.value; void load(); }}>
			{#if run && !runs.some(item => item.id === run)}<option disabled value={run}>선택할 수 없는 구성</option>{/if}
			<option value="">전체 슬라이드</option>
			{#each runs as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
		</NativeSelect>
	</label>
{/if}
{#if notice}<p role="alert" class="text-warning">{notice}</p>{/if}
{#if pdf}
	<div class="grid min-w-0 gap-1.5" data-pdf-range>
		<label class="flex min-h-7 cursor-pointer items-center gap-2 font-medium [@media(hover:none)]:min-h-11">
			<input type="checkbox" class="accent-selected" bind:checked={limited} onchange={clear} />슬라이드 범위 지정
		</label>
		{#if limited && outline}
			<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">쪽 번호
				<Input type="text" bind:value={text} aria-describedby="pdf-hint" aria-invalid={!!error}
					class="h-9 tabular-nums [@media(hover:none)]:h-11" oninput={() => { clear(); lost = false; notice = ''; }} />
			</label>
			<p id="pdf-hint" role={error ? 'alert' : undefined} class={['text-xs break-keep wrap-anywhere', error ? 'text-destructive' : 'text-muted-foreground']}>
				{#if error}{error}
				{:else if first !== 1}이 덱의 쪽 번호는 {first}번부터입니다. {pageExample(outline.slides)}처럼 적으세요.
				{:else}발표 화면의 쪽 번호를 {pageExample(outline.slides)}처럼 적으세요.{/if}
			</p>
		{/if}
	</div>
{/if}
{#if loading}<p role="status" class="text-muted-foreground">슬라이드를 읽고 있습니다.</p>{/if}
{#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
{#if noRuns}
	<Button type="button" variant="outline" class="[@media(hover:none)]:h-11" onclick={() => { run = ''; void load(); }}>전체 슬라이드 확인</Button>
{/if}
