<!-- 테마 하나로 그린 같은 자리의 슬라이드들. 이름을 누르면 판정할 테마로 고른다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Check from '@lucide/svelte/icons/circle-check';
	import Circle from '@lucide/svelte/icons/circle';
	import Expand from '@lucide/svelte/icons/maximize-2';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { WatchPicture } from './comparison.svelte.ts';
	import { statuses } from './comparison.client.ts';
	import { themeLanguagesName, UNKNOWN_LANGUAGE } from './theme-language.wire.ts';
	import type { ThemeMeta } from './theme.wire.ts';
	import ThemeSlide from './ThemeSlide.svelte';

	let { theme, decks, chosen, comparing, unsaved, problem, visible, stop, ratio, caption, src, check, watchPicture, choose, show, use, sources, copyButton, facts }: {
		theme: ThemeMeta;
		/** 이 테마를 쓰는 덱의 제목 */
		decks: readonly string[];
		/** 지금 판정하는 테마인지 */
		chosen: boolean; comparing: boolean;
		/** 저장하지 않은 판정의 상태. 없으면 비었다 */
		unsaved: string;
		/** 이 테마로 그리지 못하는 이유 */
		problem: string;
		/** 보이는 정지 자리의 번호. 덱을 그릴 수 없으면 비었다 */
		visible: number[];
		stop: number; ratio: string;
		caption: (index: number) => string;
		src: (index: number) => string;
		check: () => void; watchPicture: WatchPicture;
		choose: () => void;
		/** 그 자리를 크게 본다. id 는 닫을 때 초점이 돌아올 요소다 */
		show: (index: number, id: string) => void;
		/** 비교하는 덱에 이 테마를 쓰는지와 쓰게 하는 단추. 견본을 볼 때는 없다 */
		use?: Snippet<[ThemeMeta]>; sources: Snippet<[ThemeMeta]>; copyButton: Snippet<[ThemeMeta]>;
		/** 나란히 볼 때 이 테마의 배치 값 */
		facts?: Snippet<[ThemeMeta]>;
	} = $props();
</script>

<section class="@container min-w-0" data-theme-row={theme.id} aria-label={theme.name}>
	<div class="mb-2 flex flex-wrap items-center gap-1 [@media(hover:none)]:[&_[data-slot=button]]:min-h-11">
		<!-- 좁은 줄에서는 첫 줄에 이름과 주소 복사, 그 바로 아래에 상태와 언어, 다음 줄에 단추를 둔다. -->
		<button type="button" aria-pressed={chosen} data-choose={theme.id}
			class="flex min-w-0 max-w-full items-center gap-2 py-1 pr-1 text-left text-base font-semibold hover:underline @max-md:-order-2 [@media(hover:none)]:min-h-11 aria-pressed:text-selected"
			onclick={choose}>
			{#if chosen}<Check class="size-4 shrink-0" />{:else}<Circle class="size-4 shrink-0 text-muted-foreground" />{/if}
			<span class="min-w-0 break-keep wrap-anywhere">{theme.name}</span>
		</button>
		<span class="text-2xs text-muted-foreground @max-md:-order-1 @max-md:-mt-2 @max-md:basis-full @max-md:pl-6 [@media(hover:none)]:@max-md:-mt-3.5" data-theme-facts>{statuses[theme.status]} · {theme.languages?.length ? themeLanguagesName(theme.languages) : '언어 ' + UNKNOWN_LANGUAGE} · <span title={decks.join('\n') || undefined}>{decks.length ? `쓰는 덱 ${decks.length}개` : '쓰는 덱 없음'}</span></span>
		{#if unsaved}<span class="text-2xs font-medium @max-md:-order-2" data-unsaved>평가 {unsaved}</span>{/if}
		<span class="inline-flex shrink-0 @max-md:-order-2">{@render copyButton(theme)}</span>
		<!-- 좁은 줄에서 쓸 수 없는 까닭은 두 단추 아래에 편다. -->
		{@render use?.(theme)}
		<Button variant="outline" class={['ml-auto', use ? '@max-md:ml-0' : '@max-md:-order-2']} data-expand={theme.id} id={'expand-' + theme.id} disabled={!visible.length}
			aria-label={theme.name + ' 크게 보기'} onclick={() => show(stop, 'expand-' + theme.id)}>
			<Expand />크게 보기
		</Button>
	</div>
	{@render facts?.(theme)}
	{#if problem}
		<p data-theme-error={theme.id} class="py-2">{problem}</p>
	{:else if visible.length}
		<div class="grid gap-2" style:grid-template-columns={'repeat(' + visible.length + ', minmax(0, 1fr))'} data-slides>
			{#each visible as index (index)}
				{@const id = 'slide-' + theme.id + '-' + index}
				{@const picture = src(index)}
				{#key picture}
					<ThemeSlide {id} src={picture} {ratio} {index} {check} {watchPicture} name={theme.name + ' ' + caption(index)}
						priority={(index === stop ? 3 : 0) + (chosen ? 2 : comparing ? 1 : 0)}
						current={index === stop && chosen} show={() => show(index, id)} />
				{/key}
			{/each}
		</div>
	{/if}
	<div class="mt-2">{@render sources(theme)}</div>
</section>

<style>
	button { cursor: pointer; }
	button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
</style>
