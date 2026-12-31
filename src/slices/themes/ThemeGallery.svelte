<!-- 한 테마로 그린 레이아웃을 이름과 함께 모아 본다. 슬라이드마다 다 나타난 마지막 장면을 보이고, 누르면 그 자리를 크게 연다. -->
<script lang="ts">
	import type { WatchPicture } from './comparison.svelte.ts';
	import { fullPositionLabel, type StopPlace } from './positions.client.ts';
	import type { SpecimenLayout } from './specimen-layouts.values.ts';
	import ThemeSlide from './ThemeSlide.svelte';
	import type { ThemeMeta } from './theme.wire.ts';

	let { theme, places, total, stop, ratio, layouts, src, check, watchPicture, show }: {
		theme: ThemeMeta;
		places: readonly StopPlace[] | null;
		total: number; stop: number; ratio: string;
		/** 견본의 레이아웃. 내용 덱이면 비었다 */
		layouts: readonly SpecimenLayout[];
		src: (index: number) => string;
		check: () => void; watchPicture: WatchPicture;
		show: (index: number, id: string) => void;
	} = $props();
	const cards = $derived(places
		? places.filter((place) => place.scene === place.sceneCount).map((place) => ({
			index: place.index, place, name: place.label ?? `슬라이드 ${place.slide}`,
			current: place.slide === places[stop]?.slide, layout: place.label ? layouts[place.slide - 1] : undefined
		}))
		: Array.from({ length: total }, (_, index) => ({ index, place: null, name: `${index + 1}번`, current: index === stop, layout: undefined })));
	const useOf = ({ name, template }: SpecimenLayout) => template === null ? '비교용 구성' : template === name ? '템플릿' : `‘${template}’ 템플릿`;
</script>

<ul class="layouts" aria-label={theme.name + ' 레이아웃'} data-layouts>
	{#each cards as { index, place, name, current, layout } (index)}
		{@const id = 'layout-' + index}
		{@const picture = src(index)}
		<li class="min-w-0" data-layout={layout?.id}>
			{#key picture}
				<div class="grid">
					<ThemeSlide {id} src={picture} {ratio} {index} {check} {watchPicture} name={theme.name + ' ' + fullPositionLabel(place, index, total)}
						priority={current ? 1 : 0} {current} show={() => show(index, id)} />
				</div>
			{/key}
			<p class="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
				<span class="text-xs font-semibold">{name}</span>
				{#if layout}<span class="text-2xs text-muted-foreground">{useOf(layout)}</span>{/if}
			</p>
		</li>
	{/each}
</ul>
{#if layouts.length && places?.[0]?.label}
	<p class="text-2xs text-muted-foreground">‘템플릿’은 덱에 한 장으로 추가할 수 있습니다. ‘비교용 구성’은 테마의 글꼴과 색을 견주려고 손으로 배치한 화면입니다.</p>
{/if}

<style>
	.layouts { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr)); gap: 1.25rem 1rem; }
	@media (width < 40rem) { .layouts { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem 0.75rem; } }
</style>
