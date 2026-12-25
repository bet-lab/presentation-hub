<!-- 덱을 그 자리부터 트는 플레이어. 한 단계 차이는 움직이며 넘기고, 더 멀면 그 자리를 바로 그린다. 다른 덱이나 슬라이드로 바뀌면 다 그릴 때까지 보이지 않는다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { DeckJson } from './format.wire.ts';
	import type { PreviewGenerationJson } from './preview.client.ts';

	let { generation, deck, slide, at, title, onstop }: {
		generation: PreviewGenerationJson;
		deck: DeckJson;
		/** 보고 있는 슬라이드 */
		slide: string | undefined;
		at: number;
		title: string;
		/** 그 자리를 다 그렸다. 플레이어가 없어지면 at이 없다 */
		onstop(at?: number): void;
	} = $props();
	let frame = $state<HTMLIFrameElement>();
	/** 플레이어 문서를 읽은 횟수. 버전의 차례가 바뀌어 iframe의 자리를 옮기면 브라우저가 문서를 새로 읽는다 */
	let loads = $state(0);
	let drawn = $state(false);
	let problem = $state<string | null>(null);
	let seq = 0;
	let placed: { deck: DeckJson | null; slide: string | undefined; at: number } | null = null;

	const post = (message: object) => frame?.contentWindow?.postMessage(message, location.origin);

	$effect(() => {
		if (!loads) return;
		const next = { deck, slide, at };
		untrack(() => {
			const step = placed?.deck === next.deck ? next.at - placed.at : null;
			const moved = step === null || placed?.slide !== next.slide;
			placed = next;
			if (step === 0) return;
			if (step === 1 || step === -1) return post({ type: 'key', code: step === 1 ? 'ArrowRight' : 'ArrowLeft', shiftKey: false });
			// 앞 슬라이드나 앞 덱의 모습이 이 버전의 이름을 달고 보이지 않게 한다.
			if (moved) drawn = false;
			const { sceneMetas, scenes, themes } = generation;
			post({ type: 'deck', seq: ++seq, deck: next.deck, sceneMetas, scenes, themes, at: next.at });
		});
	});

	function receive({ source, origin, data }: MessageEvent) {
		if (!source || source !== frame?.contentWindow || origin !== location.origin || !data || data.seq !== seq || !placed) return;
		if (data.type === 'stop' && typeof data.at === 'number') problem = null;
		else if (data.type === 'stop-failed' || data.type === 'deck-rejected') problem = String(data.message);
		else return;
		// 거절한 플레이어에는 넘길 덱이 없다. 다음 자리로 갈 때 덱부터 다시 보낸다.
		if (data.type === 'deck-rejected') placed = { ...placed, deck: null };
		drawn = data.type !== 'deck-rejected';
		// 그리지 못한 것을 기다리면 나란히 놓은 다른 버전까지 멈춘다.
		onstop(typeof data.at === 'number' ? data.at : placed.at);
	}

	/** 새로 읽은 문서에는 덱이 없다. 앞 문서에 그린 것을 잊고 처음부터 보낸다 */
	function load() {
		placed = null;
		drawn = false;
		onstop();
		loads++;
	}

	$effect(() => () => onstop());
</script>

<svelte:window onmessage={receive} />
<iframe bind:this={frame} src={generation.player} {title} tabindex="-1" data-drawn={drawn ? at : undefined}
	class="pointer-events-none absolute inset-0 block size-full border-0" class:invisible={!drawn} onload={load}></iframe>
{#if problem !== null}
	<p role="status" class="problem absolute inset-x-0 bottom-0 bg-background/90 px-3 py-1.5 text-2xs text-warning" title={problem}>이 버전을 다 그리지 못했습니다.</p>
{/if}
