<script lang="ts">
	import { tick } from 'svelte';
	import { adjust, dragPin, pointInPin, projection, type Canvas, type Picture, type Region } from './pin.client.ts';

	let { frame, picture, canvas, region, selecting, change, complete }: {
		frame: HTMLIFrameElement | null;
		picture: Picture;
		canvas: Canvas;
		region: Region;
		selecting: boolean;
		change(box: Region): void;
		complete(): void;
	} = $props();

	type Drag = {
		id: number; start: { x: number; y: number }; action: 'move' | 'draw' | 'resize';
		picture: Picture; width: number; height: number;
	};
	let surface = $state<HTMLButtonElement>();
	let drag = $state.raw<Drag | null>(null);
	let live = $state.raw<Region | null>(null);
	const selected = $derived(live ?? region);
	const box = $derived(projection(picture.layout, selected));
	const stage = $derived(projection(picture.layout, { x: 0, y: 0, ...canvas }));

	function stop() {
		const id = drag?.id;
		drag = live = null;
		if (id !== undefined && surface?.hasPointerCapture(id)) surface.releasePointerCapture(id);
	}

	$effect(() => {
		if (selecting) void tick().then(() => surface?.focus({ preventScroll: true }));
	});
	$effect(() => {
		if (drag && (drag.picture !== picture || !selecting)) stop();
	});

	function pointer(event: PointerEvent) {
		const viewport = frame?.contentWindow;
		const { layout } = picture;
		if (!frame || !viewport || viewport.innerWidth !== layout.width || viewport.innerHeight !== layout.height ||
			viewport.devicePixelRatio !== layout.dpr) return null;
		const bounds = frame.getBoundingClientRect();
		if (drag && (drag.picture !== picture || drag.width !== bounds.width || drag.height !== bounds.height)) return null;
		const point = pointInPin(canvas, layout, bounds, { x: event.clientX, y: event.clientY }, !drag);
		return point && { point, bounds };
	}

	function down(event: PointerEvent) {
		if (drag || event.button !== 0 || !event.isPrimary) return;
		// 여백도 선택 단추 안이다. WebKit이 기본 동작으로 본문에 초점을 넘기지 않게 한다.
		event.preventDefault();
		surface?.focus({ preventScroll: true });
		const hit = pointer(event);
		if (!hit) return;
		surface?.setPointerCapture(event.pointerId);
		const { point, bounds: { width, height } } = hit;
		const { x, y, w, h } = region;
		const reach = event.pointerType === 'touch' ? 20 : 12;
		const corner = Math.abs(point.x - x - w) * picture.layout.s * width / picture.layout.width <= reach &&
			Math.abs(point.y - y - h) * picture.layout.s * height / picture.layout.height <= reach;
		const inside = point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h;
		drag = { start: point, action: corner ? 'resize' : inside ? 'move' : 'draw', id: event.pointerId, width, height, picture };
	}

	function move(event: PointerEvent) {
		if (!drag || drag.id !== event.pointerId) return;
		const hit = pointer(event);
		if (!hit) return stop();
		live = dragPin(canvas, region, drag.action, drag.start, hit.point);
		if (event.type !== 'pointerup') return;
		const next = live;
		stop();
		if (next) {
			change(next);
			complete();
		}
	}

	function lost(event: PointerEvent) {
		if (event.pointerId === drag?.id) stop();
	}

	function keys(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.key === 'Escape' && drag) {
			event.preventDefault();
			event.stopPropagation();
			stop();
		} else if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			if (!drag && !event.repeat) complete();
		} else {
			const dx = event.key === 'ArrowLeft' ? -8 : event.key === 'ArrowRight' ? 8 : 0;
			const dy = event.key === 'ArrowUp' ? -8 : event.key === 'ArrowDown' ? 8 : 0;
			if (!dx && !dy) return;
			event.preventDefault();
			if (!drag) change(adjust(canvas, region, dx, dy, event.shiftKey));
		}
	}
</script>

<svelte:window onblur={stop} />
<svelte:document onvisibilitychange={stop} />

<div class="pointer-events-none absolute inset-0 z-2" data-pin-layer>
	{#if selecting}
		<button type="button" aria-label="캔버스 영역 선택" aria-describedby="request-pin-keys"
			class="pointer-events-auto absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
			bind:this={surface} data-pin-input onkeydown={keys} onblur={stop}
			onpointerdown={down} onpointermove={move} onpointerup={move} onpointercancel={lost} onlostpointercapture={lost}
			ondragover={(event) => event.preventDefault()} ondrop={(event) => event.preventDefault()}>
			<!-- 그림에서 시작한 끌기만 핀이 맡고 여백에서는 터치로 스크롤할 수 있다. -->
			<span class="absolute cursor-crosshair touch-none" aria-hidden="true"
				style:left={stage.x + '%'} style:top={stage.y + '%'} style:width={stage.w + '%'} style:height={stage.h + '%'}></span>
		</button>
		<p class="sr-only" id="request-pin-keys">방향키로 움직이고 Shift와 방향키로 크기를 바꿉니다. Enter로 확정하고 Escape로 취소합니다.</p>
		<p class="sr-only" role="status">왼쪽 {Math.round(selected.x)}, 위 {Math.round(selected.y)}, 너비 {Math.round(selected.w)}, 높이 {Math.round(selected.h)}</p>
	{/if}
	<div class="absolute" aria-hidden="true" data-request-region
		data-x={selected.x} data-y={selected.y} data-w={selected.w} data-h={selected.h}
		style:left={box.x + '%'} style:top={box.y + '%'} style:width={box.w + '%'} style:height={box.h + '%'}>
		<span class="absolute inset-0 border-2 border-dashed border-selected"></span>
		<span class="absolute -top-1.5 -left-1.5 size-3 rounded-full border border-background bg-selected"></span>
		{#if selecting}<span class="absolute -right-1.5 -bottom-1.5 size-3 border border-background bg-selected"></span>{/if}
	</div>
</div>
