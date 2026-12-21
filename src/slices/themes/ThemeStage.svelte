<script lang="ts">
	let { src, stop, ratio, name }: { src: string; stop: number; ratio: string; name: string } = $props();
	type Deck = { ready(): Promise<void>; seek(at: number): Promise<void> };
	let frame: HTMLIFrameElement;
	let player = $state.raw<Deck>();
	let drawn = $state<number>();
	let failed = $state(false);
	let queued = Promise.resolve();

	function loaded() {
		player = (frame.contentWindow as (Window & { __deck?: Deck }) | null)?.__deck;
		failed = !player;
	}

	// 한 문서의 seek는 순차 실행하고 사이에 지나간 자리는 건너뛴다.
	$effect(() => {
		const deck = player;
		const target = stop;
		if (!deck) return;
		let active = true;
		queued = queued.then(async () => {
			if (!active) return;
			failed = false;
			await deck.ready();
			if (!active) return;
			await deck.seek(target);
			await deck.ready();
			if (active) drawn = target;
		}).catch(() => { if (active) failed = true; });
		return () => { active = false; };
	});
</script>

<div class="relative w-full overflow-hidden bg-canvas ring-1 ring-stage-line" style:aspect-ratio={ratio}
	data-stage={failed ? 'error' : drawn === stop ? 'ready' : 'pending'} aria-busy={drawn !== stop && !failed}>
	<iframe bind:this={frame} title={name + ' 크게 보기'} {src} onload={loaded} tabindex="-1"
		class="pointer-events-none absolute inset-0 size-full" class:invisible={drawn !== stop || failed}></iframe>
	<div class="absolute inset-0 grid place-items-center">
		{#if failed}<p role="alert">장표를 그리지 못했습니다.</p>
		{:else if drawn !== stop}<p role="status">장표를 준비하고 있습니다.</p>{/if}
	</div>
</div>
