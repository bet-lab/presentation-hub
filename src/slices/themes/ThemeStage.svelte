<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { Input } from './theme-draft.client.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { src, stop, ratio, name, check, overlay, onshow, keep = false, fixed, preview, onfonts }: {
		preview?: Input; onfonts?: (missing: boolean | undefined) => void;
		/** 전체 비교와 초안은 창 너비에 반응하는 테마도 캔버스의 비율과 폭으로 그린다. */
		fixed?: { w: number; h: number };
		/** 화면 밖으로 밀려나도 그림을 떼지 않는다. 옆의 표가 이 그림에 값을 묻는 동안 쓴다 */
		keep?: boolean;
		overlay?: Snippet<[HTMLIFrameElement]>; onshow?: (show: boolean) => void;
		check: () => void; src: string; stop: number; ratio: string; name: string } = $props();
	type Deck = { ready(): Promise<void>; seek(at: number): Promise<void> };
	let frame = $state<HTMLIFrameElement>();
	let container: HTMLDivElement;
	let width = $state(0);
	let visible = $state(false);
	let hidden = $state(false);
	const live = $derived((visible || keep) && !hidden);
	let player = $state.raw<Deck>();
	let drawn = $state<number>();
	let failed = $state(false);
	let queued = Promise.resolve();

	onMount(() => {
		onshow?.(true);
		const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
		observer.observe(container);
		const visibility = () => { hidden = document.hidden; };
		visibility();
		document.addEventListener('visibilitychange', visibility);
		return () => {
			onshow?.(false);
			observer.disconnect();
			document.removeEventListener('visibilitychange', visibility);
		};
	});

	$effect(() => {
		if (!live || failed) {
			player = undefined;
			drawn = undefined;
			queued = Promise.resolve();
		}
	});

	function isDeck(value: unknown): value is Deck {
		return typeof value === 'object' && value !== null && 'ready' in value && typeof value.ready === 'function'
			&& 'seek' in value && typeof value.seek === 'function';
	}

	function loaded() {
		const view = frame?.contentWindow;
		const deck = view && '__deck' in view ? view.__deck : undefined;
		player = isDeck(deck) ? deck : undefined;
		failed = !player;
		if (failed) check();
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
		}).catch(() => { if (active) { failed = true; check(); } });
		return () => { active = false; };
	});

	$effect(() => {
		if (!preview || !frame || drawn !== stop || failed || !live) return;
		const view: (Window & { __deckPreviewTheme?(values: Input | null): boolean | undefined }) | null = frame.contentWindow;
		const apply = view?.__deckPreviewTheme;
		if (!apply) return;
		const missing = apply(preview);
		onfonts?.(!!missing);
		return () => { apply(null); onfonts?.(undefined); };
	});
</script>

<div bind:this={container} bind:clientWidth={width} class="relative w-full overflow-hidden bg-canvas ring-1 ring-stage-line" style:aspect-ratio={ratio}
	data-stage={failed ? 'error' : drawn === stop ? 'ready' : 'pending'} aria-busy={drawn !== stop && !failed}>
	{#if live && !failed}
		<iframe inert bind:this={frame} title={name + ' 크게 보기'} {src} onload={loaded} tabindex="-1"
			class={['pointer-events-none absolute inset-0 size-full origin-top-left', drawn !== stop && 'invisible']}
			style:width={fixed && fixed.w + 'px'} style:height={fixed && fixed.h + 'px'}
			style:transform={fixed && 'scale(' + width / fixed.w + ')'}></iframe>
	{/if}
	<div class="absolute inset-0 grid place-items-center">
		{#if failed}<p role="alert">슬라이드를 표시하지 못했습니다. <Button variant="outline" onclick={() => failed = false}>다시 시도</Button></p>
		{:else if drawn !== stop}<p role="status">슬라이드를 준비하고 있습니다.</p>{/if}
	</div>
	{#if overlay && frame && drawn === stop && !failed && live}
		{@render overlay(frame)}
	{/if}
</div>
