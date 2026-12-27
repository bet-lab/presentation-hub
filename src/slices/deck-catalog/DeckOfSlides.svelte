<!-- 고른 슬라이드로 시작하는 새 덱 창. 덱 목록 밖의 화면이 쓰도록 테마 목록을 스스로 읽는다. -->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { ChosenSlides } from './create-deck.client.ts';
	import CreateDeck from './CreateDeck.svelte';
	import { listedThemes, loadThemes } from './theme-names.svelte.ts';

	let { themesUrl, ...rest }: Pick<ComponentProps<typeof CreateDeck>, 'ports' | 'writable' | 'taken' | 'retry'> & { themesUrl: string } = $props();
	let dialog: CreateDeck;

	/** id와 제목은 창에서 정한다 */
	export function show(chosen: ChosenSlides, trigger: HTMLElement) {
		dialog.show(chosen, trigger);
	}

	$effect(() => loadThemes(themesUrl));
</script>

<CreateDeck bind:this={dialog} {...rest} themes={listedThemes(themesUrl)} />
