<!-- 그림 한 장을 창 가득 본다. 키운 그림은 끌거나 스크롤해서 보고, 쪽이나 캡처가 여럿이면 앞뒤로 넘긴다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import MinusIcon from '@lucide/svelte/icons/minus';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { enlarged, fitScale, keepPoint, nextScale } from './viewer.client.ts';

	let { open = $bindable(false), title, pictures, index, choose, restore }: {
		open?: boolean; title: string; index: number; choose: (index: number) => void; restore: () => void;
		pictures: { src: string; name: string }[];
	} = $props();
	const picture = $derived(pictures[index]);
	let width = $state(0);
	let height = $state(0);
	let naturalWidth = $state(0);
	let naturalHeight = $state(0);
	let failed = $state<string>();
	/** 창에 맞춘 동안에는 비워 둔다. 창 크기가 바뀌면 배율도 따라간다. */
	let zoom = $state<number>();
	let stage = $state<HTMLDivElement>();
	let grabbed = $state.raw<{ x: number; y: number; left: number; top: number }>();
	let dragged = $state(false);
	const fit = $derived(fitScale({ width: naturalWidth, height: naturalHeight }, { width, height }));
	const scale = $derived(Math.max(zoom ?? fit, fit));

	// 다른 그림은 다시 창에 맞춘다.
	$effect.pre(() => {
		void picture?.src;
		void open;
		zoom = undefined;
	});

	/** 누른 자리나 창의 가운데를 붙들고 배율을 바꾼다. */
	async function resize(next: number, x = width / 2, y = height / 2) {
		if (!stage) return;
		const { scrollLeft, scrollTop } = stage;
		const before = scale;
		zoom = next > fit ? next : undefined;
		await tick();
		stage.scrollLeft = keepPoint({ at: x, scroll: scrollLeft, frame: width, before: naturalWidth * before, after: naturalWidth * next });
		stage.scrollTop = keepPoint({ at: y, scroll: scrollTop, frame: height, before: naturalHeight * before, after: naturalHeight * next });
	}

	/** 손가락은 브라우저의 스크롤로 옮긴다. */
	function grab(event: PointerEvent) {
		dragged = false;
		if (!stage || event.button || event.pointerType === 'touch') return;
		stage.setPointerCapture(event.pointerId);
		grabbed = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
	}

	function drag(event: PointerEvent) {
		if (!stage || !grabbed) return;
		const [dx, dy] = [event.clientX - grabbed.x, event.clientY - grabbed.y];
		if (Math.hypot(dx, dy) > 3) dragged = true;
		if (!dragged) return;
		stage.scrollLeft = grabbed.left - dx;
		stage.scrollTop = grabbed.top - dy;
	}

	/** 끌었다 놓은 것은 누름으로 치지 않는다. */
	function toggle(event: MouseEvent) {
		if (dragged || !stage) return;
		const box = stage.getBoundingClientRect();
		void resize(zoom === undefined ? enlarged(fit) : fit, event.clientX - box.left, event.clientY - box.top);
	}

	/** 그림을 키운 동안 그림에 초점이 있으면 방향키는 그림을 옮긴다. */
	function key(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
		const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
		if (step && !(zoom !== undefined && event.target === stage)) {
			event.preventDefault();
			if (pictures[index + step]) choose(index + step);
		} else if (event.key === '+' || event.key === '=') void resize(nextScale(scale, fit, true));
		else if (event.key === '-') void resize(nextScale(scale, fit, false));
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content closable={false} onkeydown={key} aria-describedby={undefined} data-toast-free
		onCloseAutoFocus={(event) => { event.preventDefault(); restore(); }}
		class="inset-0 h-dvh max-w-none translate-0 grid-rows-[auto_minmax(0,1fr)] gap-0 rounded-none bg-background p-0 sm:max-w-none">
		<div class="flex min-h-bar min-w-0 items-start gap-2 border-b px-page py-1.5">
			<div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
				<Dialog.Title class="min-w-0 flex-1 basis-52 truncate leading-7 [@media(hover:none)]:leading-11">{title}</Dialog.Title>
				{#if pictures.length > 1}
					<div class="flex items-center" role="group" aria-label="그림 넘기기">
						<!-- design-lint: arrow-only — 이전 그림으로 넘기는 단추. 이름은 aria-label 이 말한다 -->
						<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="이전 그림"
							disabled={index <= 0} onclick={() => choose(index - 1)}><ChevronLeftIcon /></Button>
						<span class="min-w-14 text-center tabular-nums" aria-live="polite">{index + 1} / {pictures.length}</span>
						<!-- design-lint: arrow-only — 다음 그림으로 넘기는 단추. 이름은 aria-label 이 말한다 -->
						<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="다음 그림"
							disabled={index >= pictures.length - 1} onclick={() => choose(index + 1)}><ChevronRightIcon /></Button>
					</div>
				{/if}
				<div class="flex items-center" role="group" aria-label="배율">
					<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="축소"
						disabled={scale <= fit} onclick={() => resize(nextScale(scale, fit, false))}><MinusIcon /></Button>
					<span class="min-w-10 text-center tabular-nums">{Math.round(scale * 100)}%</span>
					<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="확대"
						disabled={nextScale(scale, fit, true) <= scale} onclick={() => resize(nextScale(scale, fit, true))}><PlusIcon /></Button>
					<Button variant="ghost" class="max-sm:hidden" disabled={zoom === undefined} onclick={() => resize(fit)}>창에 맞춤</Button>
				</div>
			</div>
			<Dialog.Close>
				{#snippet child({ props })}
					<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="닫기" {...props}><XIcon /></Button>
				{/snippet}
			</Dialog.Close>
		</div>
		<div class="relative min-h-0 min-w-0 bg-canvas" bind:clientWidth={width} bind:clientHeight={height}>
			{#if picture && failed !== picture.src}
				<!-- 누르기는 배율 단추와 + - 키로도 하는 일의 지름길이다. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<div bind:this={stage} role="region" aria-label="그림" tabindex="0"
					onpointerdown={grab} onpointermove={drag} onpointerup={() => grabbed = undefined} onpointercancel={() => grabbed = undefined} onclick={toggle}
					class={['absolute inset-0 grid outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring',
						zoom === undefined ? 'cursor-zoom-in overflow-hidden' : ['overflow-auto', grabbed ? 'cursor-grabbing' : 'cursor-grab']]}>
					<img src={picture.src} alt={picture.name} draggable="false" bind:naturalWidth bind:naturalHeight onerror={() => failed = picture.src}
						class={['m-auto max-w-none select-none', !naturalWidth && 'invisible']} style:width={naturalWidth * scale + 'px'} />
				</div>
			{:else}
				<p role="status" class="grid h-full place-items-center p-page text-muted-foreground">그림을 불러오지 못했습니다.</p>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
