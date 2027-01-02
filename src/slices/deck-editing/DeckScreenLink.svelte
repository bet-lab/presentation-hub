<!-- 이 덱의 편집 화면과 버전 고르기, 테마 비교 화면을 오가는 단추. 옮겨 간 화면은 저장한 판을 읽으므로 저장을 마친 뒤에 간다. -->
<script lang="ts">
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { onDestroy, type ComponentProps, type Snippet } from 'svelte';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorPart } from './editor.client.ts';

	let { view, actions, to, segment, icon, children, ...rest }: EditorPart & Omit<ComponentProps<typeof Button>, 'href' | 'onclick' | 'children'> & {
		to: 'edit' | 'versions' | 'themes';
		/** 그 화면에서 처음 보일 구간 */
		segment?: string;
		/** 저장을 기다리는 동안 도는 표시로 바뀐다 */
		icon?: Snippet;
		children?: Snippet;
	} = $props();
	const life = new AbortController();
	onDestroy(() => life.abort());
	let waiting = $state(false);
	let saved = false;
	let link = $state<HTMLElement | null>(null);
	const href = $derived.by(() => {
		const { deck: { id }, workspace: name } = view;
		if (to === 'themes') {
			const query = new SvelteURLSearchParams({ deck: id });
			const here = view.target;
			if (here) {
				const beat = 'beat' in here ? here.beat : 0;
				const index = view.deck.segments.findIndex((item) => item.id === here.segment);
				const first = view.deck.segments.slice(0, index).reduce((sum, item) => sum + item.beats.length + 1, 0);
				query.set('segment', here.segment);
				query.set('beat', String(beat));
				query.set('stop', String(first + beat));
			}
			return name === undefined ? resolve(`/(hub)/(live)/themes?${query}`) : resolve(`/(hub)/w/[name]/themes?${query}`, { name });
		}
		const search: '' | `?${string}` = segment === undefined ? '' : `?${new URLSearchParams({ segment })}`;
		if (name === undefined) {
			return to === 'edit' ? resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id }) : resolve(`/(hub)/(live)/decks/[id]/versions${search}`, { id });
		}
		return to === 'edit' ? resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { name, id }) : resolve(`/(hub)/w/[name]/decks/[id]/versions${search}`, { name, id });
	});

	async function go(event: MouseEvent) {
		// 새 탭이나 새 창으로 열 때는 브라우저에 맡긴다.
		if (saved || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		if (waiting) return;
		waiting = true;
		saved = await actions.saved(life.signal);
		// Enter로 누른 클릭이 도는 동안 크롬은 같은 단추의 click()을 무시한다. 저장할 것이 없어 바로 끝나도 그 클릭이 끝난 뒤에 옮겨 간다.
		await new Promise((done) => { setTimeout(done); });
		waiting = false;
		if (life.signal.aborted) return;
		if (saved) link?.click();
		else actions.notify('덱을 저장하지 못해 이 화면에 머뭅니다.');
		saved = false;
	}
</script>

<Button {...rest} bind:ref={link} {href} onclick={go} aria-busy={waiting || undefined} title={waiting ? '저장이 끝나면 옮겨 갑니다' : rest.title}>
	{#if waiting}<LoaderCircle class="motion-safe:animate-spin" aria-hidden="true" />{:else}{@render icon?.()}{/if}{@render children?.()}
</Button>
