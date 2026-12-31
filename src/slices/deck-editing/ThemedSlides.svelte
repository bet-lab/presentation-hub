<!-- 다른 덱으로 옮길 슬라이드 가운데 테마가 달라지거나 받는 테마가 언어를 지원하지 않는 것을 그 테마로 미리 보이고 알린다. 옮기는 것은 막지 않는다. -->
<script lang="ts">
	import SlidePicture from './SlidePicture.svelte';
	import type { Shot } from './take-view.client.ts';
	import type { DeckLanguage } from './ports.ts';
	import { documentLanguage, type DocumentLanguage } from './picture-look.client.ts';
	import { listedThemes, loadThemes, themeLanguages } from './theme-languages.svelte.ts';

	/** 한 줄에 놓는 그림의 수 */
	const SHOWN = 3;

	let { theme, language, slides, workspace, quiet = false }: {
		/** 받는 덱의 테마 */
		theme: string;
		/** 받는 덱의 언어. 그림의 문서 언어가 된다 */
		language: DeckLanguage | undefined;
		/** 옮길 슬라이드. shot은 그 슬라이드를 주어진 테마와 문서 언어로 그린 그림이고 language는 원래 덱의 언어다 */
		slides: readonly { key: string; theme: string; language?: DeckLanguage | undefined; canvas: { w: number; h: number }; shot(theme: string, lang: DocumentLanguage): Shot | null }[];
		workspace?: string | undefined;
		/** 언어가 맞지 않는 까닭을 이미 다른 자리에 적었다 */
		quiet?: boolean;
	} = $props();
	const rules = themeLanguages();
	$effect(() => loadThemes(workspace));
	const themes = $derived(listedThemes(workspace));
	const target = $derived(themes.find(({ id }) => id === theme));
	const warningOf = (language: DeckLanguage | undefined) => target && rules ? rules.warning(language, target) : '';
	/** 테마가 같아도 언어가 맞지 않으면 보인다 */
	const changed = $derived(slides.filter((slide) => slide.theme !== theme || warningOf(slide.language)));
	const warning = $derived(changed.map(({ language }) => warningOf(language)).find(Boolean) ?? '');
	const unknown = $derived(!!target && !warning && (!target.languages?.length || changed.some(({ language }) => !language)));
</script>

{#if changed.length}
	<section class="grid gap-1.5" aria-label="받는 덱의 테마로 본 모습" data-themed-slides>
		<p class="font-medium">‘{target?.name ?? theme}’ 테마로 본 모습{#if changed.length > SHOWN}<span class="font-normal text-muted-foreground"> · 앞의 {SHOWN}장</span>{/if}</p>
		<ul class="grid grid-cols-[repeat(3,minmax(0,8rem))] gap-2">
			{#each changed.slice(0, SHOWN) as slide (slide.key)}
				<li class="min-w-0"><SlidePicture shot={slide.shot(theme, documentLanguage(language))} canvas={slide.canvas} ahead={false} /></li>
			{/each}
		</ul>
		{#if quiet}<!-- 새 덱 창은 고른 언어와 테마로 까닭을 적는다. -->
		{:else if warning}<p class="text-warning" role="status" data-language-warning>{warning}</p>
		{:else if unknown}<p class="text-muted-foreground" data-language-warning>덱이나 테마의 언어가 미확인이라 글꼴이 맞는지는 그림으로 확인하세요.</p>{/if}
	</section>
{/if}
