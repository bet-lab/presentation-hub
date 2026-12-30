<script lang="ts">
	/** 슬라이드의 작은 그림. 새 그림이 올 때까지 앞의 그림을 그대로 보인다. */
	import { untrack } from 'svelte';
	import Clock from '@lucide/svelte/icons/clock';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import { shelf } from './picture-shelf.svelte.ts';
	import type { Shot } from './take-view.client.ts';

	let { shot, canvas, source, ahead = true }: {
		/** 지금 그릴 수 없는 모습이면 null이다 */
		shot: Shot | null;
		source?: Shot;
		canvas: { w: number; h: number };
		/** 멀리 있어도 미리 받는다. 수백 장을 한꺼번에 놓는 화면은 끄고 보이거나 곧 보일 것만 받는다 */
		ahead?: boolean;
	} = $props();
	/** 보이면 먼저, 곧 보일 만큼 가까우면 그다음에 받는다 */
	const inside = $state({ seen: false, next: false });
	const rank = $derived(inside.seen ? 'seen' : inside.next ? 'next' : null);
	// 덱이 바뀔 때마다 shot은 새 값으로 온다. 이름과 받을 주소가 그대로면 실패한 그림을 다시 청하지 않는다.
	const key = $derived(shot?.key ?? null);
	const from = $derived(shot?.url ?? (source?.key === key ? source.url : null));
	const url = $derived(key === null ? undefined : shelf.get(key));
	/** 화면에 놓은 그림. 고친 뒤에는 새 그림이 올 때까지 앞의 것이다 */
	let shown = $state.raw(untrack(() => key === null ? null : shelf.first(key)));
	$effect.pre(() => { if (key !== null && url !== undefined) shown = { key, url }; });
	$effect.pre(() => {
		if (!source || url !== undefined || source.key === key) return;
		const cached = shelf.get(source.key);
		if (cached !== undefined) shown = { key: source.key, url: cached };
	});
	$effect(() => {
		if (source && source.key !== key && rank && from === null && !shown) return shelf.want(source, rank);
	});
	const phase = $derived(key === null ? 'none' : url !== undefined ? 'drawn' : shelf.failed(key) ? 'failed' : shown ? 'behind' : 'waiting');

	$effect(() => { if (shown) return shelf.hold(shown.key); });
	$effect(() => { if (ahead && key !== null && url === undefined) return shelf.want({ key, url: from }, 'far'); });
	$effect(() => { if (key !== null && url === undefined && rank) return shelf.want({ key, url: from }, rank); });

	function watch(node: HTMLElement) {
		// 굴리는 상자를 기준으로 재야 그 상자 밖의 그림을 미리 받는다.
		const root = node.closest('[data-list-scroll],[data-picture-scroll]');
		// 가로 줄은 창의 rootMargin만 넓혀도 줄 끝에서 잘린다. 가까운 줄의 앞뒤 한 화면만 미리 받는다.
		const near = node.closest('[data-slide-row]') ? { rootMargin: '240px 0px', scrollMargin: '0px 100%' } : { rootMargin: '900px' };
		const observers = ([['seen', {}], ['next', near]] as const).map(([at, margins]) => {
			const observer = new IntersectionObserver((entries) => { inside[at] = !!entries.at(-1)?.isIntersecting; }, { root, ...margins });
			observer.observe(node);
			return observer;
		});
		return () => { for (const observer of observers) observer.disconnect(); };
	}
</script>

<span class="picture" data-picture={phase} style:aspect-ratio={canvas.w + ' / ' + canvas.h} {@attach watch}>
	{#if key !== null && shown}<img src={shown.url} alt="" decoding="sync" draggable="false" width={canvas.w} height={canvas.h} />{/if}
	{#if !ahead && inside.seen && phase === 'waiting' && from !== null}
		<span class="loading text-xs text-muted-foreground">미리보기 불러오는 중…</span>
	{:else if phase === 'none' || phase === 'failed'}
		<span class="mark" class:over={key !== null && !!shown}><ImageOff size={14} aria-hidden="true" /></span>
	{:else if phase === 'behind' || (phase === 'waiting' && from === null)}
		<span class="mark over" title={from === null ? '저장하면 그림이 바뀝니다' : '새 그림을 받는 중입니다'}><Clock size={12} aria-hidden="true" /></span>
	{/if}
</span>

<style>
	/* 글을 쓰다가 누르면 칸을 떠나며 저장이 시작되어 그림이 바뀐다. 누른 요소가 사라지면 브라우저가 클릭을 버리므로 늘 단추를 누르게 한다. */
	.picture { pointer-events: none; position: relative; display: grid; place-items: center; width: 100%; background: var(--canvas); border: 1px solid var(--stage-line); overflow: hidden; }
	img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
	.loading { animation: reveal 0s 300ms backwards; }
	@keyframes reveal { from { visibility: hidden; } to { visibility: visible; } }
	.mark { color: var(--muted-foreground); }
	.mark.over { position: absolute; right: 0.1875rem; bottom: 0.1875rem; padding: 0.125rem; background: var(--background); border-radius: calc(var(--radius) * 0.5); }
</style>
