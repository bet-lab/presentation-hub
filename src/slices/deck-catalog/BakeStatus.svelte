<!--
	덱의 판정. 발표 직전에 놓치면 안 되는 실패와 자리 표시는 표시와 색을 달아 한 줄을 다 쓰고, 검사 중은 옆 글과 한 줄에 선다.
	카드에서는 다른 말이 없으면 발표할 수 있다는 뜻이라 「발표 가능」을 그리지 않고, 제목의 설명과 읽기 프로그램에만 남긴다.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import type { ShownBake } from './list.wire.ts';

	let { id, name, bake, workspace, card = false }: { id: string; name: string; bake: ShownBake; workspace?: string; card?: boolean } = $props();

	const looks = {
		checking: { label: '검사 중', tone: '', Icon: LoaderCircleIcon },
		ready: { label: '발표 가능', tone: '', Icon: null },
		failed: { label: '검사 실패', tone: 'text-destructive', Icon: CircleAlertIcon },
		placeholder: { label: '비워 둔 칸이 남아 있습니다', tone: 'text-warning', Icon: TriangleAlertIcon }
	} satisfies Record<ShownBake['state'], object>;
	const look = $derived(looks[bake.state]);
	const asks = $derived(bake.state === 'failed' || bake.state === 'placeholder');
	const query = (segment: string, beat: number) => new URLSearchParams({ segment, beat: String(beat) });
	const reasons = { different: '다르게 그려진 곳', unchecked: '확인하지 못한 곳', migration: '새 판으로 옮길 슬라이드' };
	const places = $derived(bake.places ?? []);
	const long = $derived(places.length > 3 || places.some(({ label }) => label.length > 36));
	let expanded = $state(false);
	const visible = $derived(long && !expanded ? places.slice(0, 2) : places);
	// 손가락 화면에서는 글 속의 링크를 44px 줄로 벌리면 판정이 카드에서 떨어져 보인다. 판정과 까닭을 한 줄로 두고 그 아래에 단추로 놓는다.
	const chip = '[@media(hover:none)]:inline-flex [@media(hover:none)]:min-h-11 [@media(hover:none)]:items-center [@media(hover:none)]:rounded-md [@media(hover:none)]:border [@media(hover:none)]:px-2.5 [@media(hover:none)]:no-underline';
	const link = 'underline underline-offset-2 hover:text-selected ' + chip;
</script>

{#snippet row()}<span class="hidden basis-full [@media(hover:none)]:block" aria-hidden="true"></span>{/snippet}

<div role="status" aria-label="{name} 발표 상태" aria-atomic="true" data-bake={bake.state}
	class={[card && bake.state === 'ready' && 'sr-only', asks && 'basis-full']}>
	<div id="bake-{id}" class="flex min-w-0 flex-wrap items-baseline gap-x-2 text-2xs text-muted-foreground [@media(hover:none)]:gap-y-1">
		<span class={['inline-flex items-baseline gap-1', look.tone, asks ? 'text-xs font-semibold' : 'font-medium']}>
			{#if look.Icon}<look.Icon class={['size-3.5 shrink-0 self-center', bake.state === 'checking' && 'animate-spin motion-reduce:animate-none']} aria-hidden="true" />{/if}
			{look.label}
		</span>
		{#each visible as place, i (place.reason + '/' + place.segment)}
			{@const first = visible[i - 1]?.reason !== place.reason}
			{#if first && i > 0}{@render row()}{/if}
			<span class="min-w-0 break-keep wrap-anywhere [@media(hover:none)]:contents">
				{#if first}<span>{reasons[place.reason]}</span>{@render row()}{/if}
				<a class={['font-medium text-foreground', link]}
					href={workspace === undefined ? resolve(`/(hub)/(live)/decks/[id]/edit?${query(place.segment, place.beat)}`, { id })
						: resolve(`/(hub)/w/[name]/decks/[id]/edit?${query(place.segment, place.beat)}`, { name: workspace, id })}>
					{long && !expanded && place.label.length > 36 ? place.label.slice(0, 32) + '…' : place.label}
				</a>{#if visible[i + 1]?.reason === place.reason}<span class="[@media(hover:none)]:hidden">,</span>{/if}
			</span>
		{/each}
		{#if long}
			<button type="button" class={['ms-1 [@media(hover:none)]:ms-0', link]} aria-expanded={expanded}
				onclick={() => { expanded = !expanded; }}>{expanded ? '접기' : '전체 보기'}</button>
		{/if}
	</div>
</div>
