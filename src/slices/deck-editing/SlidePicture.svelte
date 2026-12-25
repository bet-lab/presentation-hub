<script lang="ts">
	/** 슬라이드의 작은 그림. 새 그림이 올 때까지 앞의 그림을 그대로 보인다. */
	import { untrack } from 'svelte';
	import Clock from '@lucide/svelte/icons/clock';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import { shelf } from './picture-shelf.svelte.ts';
	import type { Shot } from './take-view.client.ts';

	let { shot, canvas }: {
		/** 지금 그릴 수 없는 모습이면 null이다 */
		shot: Shot | null;
		canvas: { w: number; h: number };
	} = $props();
	let near = $state(false);
	const url = $derived(shot ? shelf.get(shot.key) : undefined);
	/** 화면에 놓은 그림. 고친 뒤에는 새 그림이 올 때까지 앞의 것이다 */
	let shown = $state.raw(untrack(() => shot && url !== undefined ? { key: shot.key, url } : null));
	$effect.pre(() => { if (shot && url !== undefined) shown = { key: shot.key, url }; });
	const phase = $derived(!shot ? 'none' : url !== undefined ? 'drawn' : shelf.failed(shot.key) ? 'failed' : shown ? 'behind' : 'waiting');

	$effect(() => { if (shown) return shelf.hold(shown.key); });
	$effect(() => { if (shot && url === undefined) return shelf.want(shot, 'far'); });
	$effect(() => { if (shot && url === undefined && near) return shelf.want(shot, 'seen'); });

	function watch(node: HTMLElement) {
		// 굴리는 상자를 기준으로 재야 다음 그림을 미리 받는다.
		const observer = new IntersectionObserver((entries) => { near = !!entries.at(-1)?.isIntersecting; },
			{ root: node.closest('[data-list-scroll]'), rootMargin: '900px' });
		observer.observe(node);
		return () => observer.disconnect();
	}
</script>

<span class="picture" data-picture={phase} style:aspect-ratio={canvas.w + ' / ' + canvas.h} {@attach watch}>
	{#if shot && shown}<img src={shown.url} alt="" decoding="sync" draggable="false" width={canvas.w} height={canvas.h} />{/if}
	{#if phase === 'none' || phase === 'failed'}
		<span class="mark" class:over={!!shot && !!shown}><ImageOff size={14} aria-hidden="true" /></span>
	{:else if shot?.url === null && url === undefined}
		<span class="mark over" title="저장하면 그림이 바뀝니다"><Clock size={12} aria-hidden="true" /></span>
	{/if}
</span>

<style>
	/* 글을 쓰다가 누르면 칸을 떠나며 저장이 시작되어 그림이 바뀐다. 누른 요소가 사라지면 브라우저가 클릭을 버리므로 늘 단추를 누르게 한다. */
	.picture { pointer-events: none; position: relative; display: grid; place-items: center; width: 100%; background: var(--canvas); border: 1px solid var(--stage-line); overflow: hidden; }
	img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
	.mark { color: var(--muted-foreground); }
	.mark.over { position: absolute; right: 0.1875rem; bottom: 0.1875rem; padding: 0.125rem; background: var(--background); border-radius: calc(var(--radius) * 0.5); }
</style>
