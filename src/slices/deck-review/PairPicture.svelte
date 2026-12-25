<!-- 멈춘 그림 한 장. 다음 그림을 받는 동안 잠깐은 앞 그림을 두어 넘길 때 깜빡이지 않게 한다 -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { Pictures } from './picture-queue.client.ts';

	let { pictures, src, ratio, name, reopen }: {
		pictures: Pictures;
		/** 덱을 여는 중이면 undefined, 그릴 수 없으면 null이다. */
		src: string | null | undefined;
		ratio: string; name: string;
		/** again이면 사용자가 다시 시도한 것이다. 다시 열지 않았으면 거짓이다. */
		reopen: (again?: boolean) => boolean;
	} = $props();

	/** 이보다 오래 걸리면 앞 그림을 지우고 받는 중임을 알린다. */
	const PATIENCE = 200;
	let drawn = $state.raw<{ src: string; url: string } | null>(null);
	let failed = $state(false);
	let late = $state(false);
	const ready = $derived(!!src && drawn?.src === src);
	const broken = $derived(src === null || failed);

	$effect(() => {
		failed = false;
		late = false;
		const clock = setTimeout(() => { late = true; }, PATIENCE);
		const target = src;
		const release = target ? pictures.want(target, 0, (result) => {
			if (result === 'changed') failed = !reopen();
			else if (result === 'failed') failed = true;
			else drawn = { src: target, url: result.url };
		}) : undefined;
		return () => {
			clearTimeout(clock);
			release?.();
		};
	});
</script>

<div class="relative w-full overflow-hidden bg-canvas ring-1 ring-stage-line" style:aspect-ratio={ratio}
	data-picture={broken ? 'error' : ready ? 'ready' : 'pending'} aria-busy={!ready && !broken}>
	{#if drawn && !broken && (ready || !late)}<img src={drawn.url} alt={name} class="absolute inset-0 size-full" draggable="false" decoding="sync" />{/if}
	{#if broken}
		<div role="alert" class="absolute inset-0 grid place-content-center justify-items-center gap-2 p-3 text-center text-xs break-keep">
			<p>그림을 그리지 못했습니다.</p>
			<Button variant="outline" class="[@media(hover:none)]:h-11" onclick={() => reopen(true)}>다시 시도</Button>
		</div>
	{:else if !ready && late}
		<p role="status" class="absolute inset-0 grid place-items-center p-3 text-xs text-muted-foreground">그림을 준비하고 있습니다.</p>
	{/if}
</div>
