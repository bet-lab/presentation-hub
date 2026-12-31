<!-- 그려진 화면에서 잰 여백·제목 기준선·단과, 고른 요소의 자리와 글자 값. 값마다 어디서 왔는지 적는다. 고치거나 저장하지 않는다. -->
<script lang="ts">
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { guideRows, px, sourceText } from './theme-inspect.client.ts';
	import type { ThemeInspection } from './theme-inspect.svelte.ts';
	import type { ValueSource } from './theme-inspect.wire.ts';

	let { inspection, of, basis }: { inspection: ThemeInspection; of: string; /** 어느 화면에서 잰 값인지 */ basis: string } = $props();
	const seen = $derived(inspection.of(of));
	const picked = $derived(seen?.picked && 'at' in seen.picked ? seen.picked : null);
	const missed = $derived(seen?.picked && 'missed' in seen.picked ? seen.picked.missed : null);
	const choices = $derived(seen?.elements.flatMap(({ name, text, box }, at) => box.w && box.h ? [{ at, label: text ? `${name} · ${text}` : name }] : []) ?? []);
	const rows = $derived.by(() => {
		if (!picked) return [];
		const { box, letters } = picked;
		const row = (id: string, label: string, value: string, source: ValueSource) => ({ id, label, value, source });
		return [
			row('place', '위치', `왼쪽 ${px(box.x)}, 위 ${px(box.y)}`, picked.place),
			row('width', '폭', px(box.w), picked.width),
			{ id: 'height', label: '높이', value: px(box.h), source: null },
			...(letters ? [
				row('size', '글자 크기', px(letters.size.value) + (letters.written === letters.size.value ? '' : ` (요소에는 ${px(letters.written)})`), letters.size.source),
				row('weight', '굵기', String(letters.weight.value), letters.weight.source),
				row('leading', '줄 높이', letters.leading.value === null ? 'normal' : px(letters.leading.value), letters.leading.source),
				row('tracking', '자간', letters.tracking.value === null ? 'normal' : `${Number(letters.tracking.value.toFixed(2))}px`, letters.tracking.source)
			] : [])
		];
	});
</script>

{#snippet origin(source: ValueSource)}
	{@const { owner, tokens, computed } = sourceText(source)}
	{owner}{#each tokens as token, i (token)}{i ? ', ' : ' · '}<span class="whitespace-nowrap">{token}</span>{/each}{computed ? ' 값에 따라 달라짐' : ''}
{/snippet}

<section aria-label="여백·글꼴 검사" class="min-w-0 space-y-4 text-xs" data-inspect-panel={seen ? 'ready' : 'pending'}>
	<p class="text-muted-foreground" data-inspect-basis>{basis}</p>
	{#if inspection.failed && !seen}
		<LoadFailure inline message="그림의 값을 재지 못했습니다." retry={() => inspection.pick(null)} />
	{:else if !seen}
		<p role="status">그림에서 값을 재고 있습니다.</p>
	{:else}
		<table data-inspect-guides>
			<thead><tr><th scope="col" class="w-[34%]">안내선</th><th scope="col">그려진 값</th><th scope="col" class="w-[26%]">테마 값</th></tr></thead>
			<tbody class="tabular-nums">
				{#each guideRows(seen.guides) as { id, label, value, theme } (id)}
					<tr data-inspect-guide={id}><th scope="row">{label}</th><td>{value}</td><td class="text-muted-foreground">{theme}</td></tr>
				{/each}
				{#if !seen.guides.margins}<tr><td colspan="3">잴 수 있는 글이나 그림이 없습니다.</td></tr>{/if}
			</tbody>
		</table>
		<div class="space-y-2">
			<label class="flex items-center gap-2 font-semibold">요소
				<NativeSelect aria-label="검사할 요소" class="flex-1" value={picked ? String(picked.at) : ''} disabled={!choices.length}
					onchange={(event) => inspection.pick(event.currentTarget.value ? { at: Number(event.currentTarget.value) } : null)}>
					<option value="">그림에서 누르거나 여기서 고르세요</option>
					{#each choices as { at, label } (at)}<option value={String(at)}>{label}</option>{/each}
				</NativeSelect>
			</label>
			<div role="status">
				{#if missed}
					<p data-inspect-missed={missed}>{missed === 'page-frame'
						? '쪽 번호와 출처 줄은 여기에서 잴 수 없습니다. 크기와 위치는 상세의 ‘스펙’에 있습니다.'
						: '누른 자리에 잴 수 있는 글이나 그림이 없습니다.'}</p>
				{:else if picked && !picked.letters}
					<p data-inspect-unmeasured>그림 안의 글자는 잴 수 없어 위치와 크기만 보입니다.</p>
				{/if}
			</div>
			{#if picked}
				<table data-inspect-element={picked.at}>
					<colgroup><col class="w-[26%]" /><col /></colgroup>
					<thead class="sr-only"><tr><th scope="col">항목</th><th scope="col">값과 출처</th></tr></thead>
					<tbody class="tabular-nums">
						{#each rows as { id, label, value, source } (id)}
							<tr data-inspect-value={id}><th scope="row">{label}</th>
								<td><span class="block" data-value>{value}</span><span class="block text-2xs text-muted-foreground" data-source>{#if source}{@render origin(source)}{:else}내용에 따라 정해짐{/if}</span></td></tr>
						{/each}
						{#if picked.letters}
							<tr data-inspect-value="families"><th scope="row">글꼴 후보</th>
								<td>
									<span class="block" data-value>{picked.letters.families.value.map(({ name, own }) => own ? name + ' (테마에 포함)' : name).join(', ')}</span>
									<span class="block text-2xs text-muted-foreground" data-source>{@render origin(picked.letters.families.source)}</span>
									<span class="block text-2xs text-muted-foreground">앞에서부터 찾습니다. 실제로 그린 글꼴은 확인할 수 없습니다.</span>
								</td></tr>
						{/if}
					</tbody>
				</table>
			{/if}
		</div>
	{/if}
</section>

<style>
	table { width: 100%; table-layout: fixed; text-align: left; }
	thead { border-block: 1px solid var(--border); background: var(--muted); }
	tbody { border-top: 1px solid var(--border); }
	th { font-weight: 600; }
	th, td { padding: 0.3125rem 0.5rem; vertical-align: top; word-break: keep-all; overflow-wrap: anywhere; }
	tbody tr { border-bottom: 1px solid var(--border); }
</style>
