<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { AdjustPlace } from './edit.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { SegmentJson } from './format.wire.ts';
	import { submit } from './inspector.client.ts';
	import { segmentRows } from './segment-list.client.ts';

	let { view, actions, place, matched, disabled }: EditorPart & { place: AdjustPlace; matched: Link | undefined; disabled: boolean } = $props();
	type Link = NonNullable<SegmentJson['links']>[number];
	const links = $derived(view.segment?.links ?? []);
	const link = $derived(matched ?? links.find(({ at, text, tag, of }) =>
		at === place.at && text === place.text && tag === place.tag && of === place.of));
	const to = $derived(link?.to);
	const target = $derived(to && 'segment' in to ? to.segment : '');
	const rows = $derived.by(() => {
		let page = view.deck.firstPage;
		return segmentRows(view).rows.map(row => {
			const number = page === undefined ? row.index + 1 : row.segment.skip ? null : page++;
			return { ...row, number };
		});
	});
	const slide = $derived(rows.find(row => row.id === target));
	const missing = $derived(view.deck.runs?.filter(run => view.segment && run.segments.includes(view.segment.id) &&
		!run.segments.includes(target)).map(run => run.name) ?? []);
	const original = $derived(to && 'url' in to ? to.url : '');
	let kind = $derived(original ? 'web' : link ? 'slide' : '');
	let address = $derived(original);
	let error = $state('');
	const touch = '[@media(hover:none)]:h-11';

	function save(next: Link['to']) {
		if (disabled || !view.segment) return;
		const changed = [...links];
		changed.splice(link ? links.indexOf(link) : changed.length, 1, ...next ? [{ ...place, to: next }] : []);
		error = submit({ view, actions }, { kind: 'setLinks', id: view.segment.id, links: changed });
	}
	function apply() {
		const url = address.trim();
		const parsed = URL.parse(url);
		if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
			error = 'http 또는 https로 시작하는 웹 주소를 입력하세요.';
			return;
		}
		save({ url });
	}
</script>

<div class="grid min-w-0 gap-2" data-element-link>
	<div class="flex items-center gap-2">
		<label class="flex min-w-0 grow items-center gap-2 font-medium">링크
			<NativeSelect class="grow" bind:value={kind} {disabled} onchange={() => { error = ''; }}>
				{#if !link}<option value="">없음</option>{/if}
				<option value="slide">슬라이드</option>
				<option value="web">웹 주소</option>
			</NativeSelect>
		</label>
		{#if link}
			<Button variant="ghost" size="sm" class={touch} {disabled} onclick={() => save(undefined)}>링크 삭제</Button>
		{/if}
	</div>
	{#if kind === 'slide'}
		<NativeSelect aria-label="대상 슬라이드" value={slide?.id ?? ''} {disabled}
			onchange={(event) => save({ segment: event.currentTarget.value })}>
			<option value="" disabled>대상 슬라이드 선택</option>
			{#each rows as row (row.id)}
				<option value={row.id}>{row.number === null ? '' : row.number + '. '}{row.title}{row.segment.skip ? ' (발표에서 제외)' : ''}</option>
			{/each}
		</NativeSelect>
	{:else if kind === 'web'}
		<div class="flex min-w-0 gap-2">
			<Input type="url" aria-label="웹 주소" class={touch} {disabled} bind:value={address}
				oninput={() => { error = ''; }} onkeydown={(event) => {
					if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); apply(); }
				}} />
			<Button variant="outline" class={touch} disabled={disabled || address === original} onclick={apply}>적용</Button>
		</div>
	{/if}
	{#if error}
		<p role="alert" class="text-destructive wrap-anywhere">{error}</p>
	{:else if link && !to}
		<p role="status" class="text-warning">링크가 꺼져 있습니다. 새 대상을 선택하세요.</p>
	{:else if target && (!slide || slide.segment.skip)}
		<p role="status" class="text-warning">{slide ? '대상 슬라이드를 발표에서 제외해 링크가 꺼집니다.' : '대상 슬라이드가 삭제되어 링크가 꺼졌습니다.'}</p>
	{:else if target && missing.length}
		<p role="status" class="text-warning wrap-anywhere">「{missing.join('」, 「')}」 구성에는 대상 슬라이드가 없어 링크가 꺼집니다.</p>
	{/if}
</div>
