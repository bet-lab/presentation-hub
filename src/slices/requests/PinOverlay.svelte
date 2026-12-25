<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { createObjectFinder, type ObjectPick } from './object.client.ts';
	import { objectName } from './object.values.ts';
	import type { ObjectJson } from './request.wire.ts';
	import { adjust, dragPin, pointInPin, projection, type Canvas, type Picture, type Region } from './pin.client.ts';

	let { frame, picture, canvas, region, object, suggested, selecting, change, pick, complete }: {
		frame: HTMLIFrameElement | null;
		picture: Picture;
		canvas: Canvas;
		region: Region;
		object: ObjectJson | undefined;
		/** 아직 사람이 잡지 않은 처음 사각형이다. 마우스가 그림 위에 있는 동안에는 물체를 가리지 않게 숨긴다 */
		suggested: boolean;
		selecting: boolean;
		change(box: Region): void;
		pick(found: ObjectPick): void;
		complete(): void;
	} = $props();

	/** 누른 채 이보다 적게 움직이면 끌기가 아니라 누르기다(화면 px) */
	const STILL = 4;

	type Drag = {
		id: number; start: { x: number; y: number }; action: 'move' | 'draw' | 'resize';
		picture: Picture; width: number; height: number; from: { x: number; y: number }; moved: boolean;
	};
	let surface = $state<HTMLButtonElement>();
	let drag = $state.raw<Drag | null>(null);
	let live = $state.raw<Region | null>(null);
	/** 마우스 아래의 물체. 누르거나 끌기 전까지만 두른다 */
	let hover = $state.raw<ObjectPick | null>(null);
	let pointing = $state(false);
	/** 누른 물체를 무대에 묻는 동안이다. 캔버스에 처음 물으면 몇 초 걸릴 수 있다 */
	let asking = $state(false);
	const under = $derived(selecting && !live ? hover : null);
	const hidden = $derived(selecting && suggested && pointing && !live && !under);
	const label = $derived(under ? objectName(under.object) : !selecting && object ? objectName(object) : null);
	/** 처음 사각형 위에 둔다. 단추 줄에 두면 좁은 화면에서 줄이 늘어 그림이 밀린다 */
	const hint = $derived(selecting && suggested && !live && !under ? '누르거나 끌어서 고르세요' : null);
	const selected = $derived(live ?? under?.region ?? region);
	let finder: ReturnType<typeof createObjectFinder> | undefined;
	onMount(() => {
		finder = createObjectFinder({ frame: () => frame, picture: () => picture, canvas: () => canvas });
		return () => finder?.close();
	});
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
	$effect(() => {
		void picture;
		void selecting;
		hover = null;
		pointing = false;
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
		if (drag || asking || event.button !== 0 || !event.isPrimary) return;
		// 여백도 선택 단추 안이다. WebKit이 기본 동작으로 본문에 초점을 넘기지 않게 한다.
		event.preventDefault();
		surface?.focus({ preventScroll: true });
		const hit = pointer(event);
		if (!hit) return;
		surface?.setPointerCapture(event.pointerId);
		const { point, bounds: { width, height } } = hit;
		const { x, y, w, h } = region;
		const reach = event.pointerType === 'touch' ? 20 : 12;
		const free = suggested && pointing;
		const corner = !free && Math.abs(point.x - x - w) * picture.layout.s * width / picture.layout.width <= reach &&
			Math.abs(point.y - y - h) * picture.layout.s * height / picture.layout.height <= reach;
		const inside = !free && point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h;
		drag = { start: point, action: corner ? 'resize' : inside ? 'move' : 'draw', id: event.pointerId, width, height, picture,
			from: { x: event.clientX, y: event.clientY }, moved: false };
	}

	function look(event: PointerEvent) {
		if (event.pointerType === 'touch' || asking) return;
		const hit = pointer(event);
		pointing = hit !== null;
		if (!hit) {
			hover = null;
			return;
		}
		void finder?.find(hit.point).then((found) => {
			// 답이 오기 전에 마우스가 떠났으면 그 물체는 이제 마우스 아래에 없다
			if (!drag && selecting && pointing) hover = found;
		});
	}

	async function press(now: { x: number; y: number }, otherwise: Region | null) {
		const asked = picture;
		asking = true;
		const found = await finder?.press(now) ?? null;
		asking = false;
		if (!selecting || picture !== asked) return;
		if (found) return pick(found);
		if (!otherwise) return;
		change(otherwise);
		complete();
	}

	function move(event: PointerEvent) {
		if (!drag) return look(event);
		if (drag.id !== event.pointerId) return;
		const hit = pointer(event);
		if (!hit) return stop();
		const { from } = drag;
		drag.moved ||= Math.hypot(event.clientX - from.x, event.clientY - from.y) >= STILL;
		if (!drag.moved) {
			if (event.type !== 'pointerup') return;
			const { start } = drag;
			const otherwise = dragPin(canvas, region, drag.action, start, start);
			stop();
			void press(start, otherwise);
			return;
		}
		hover = null;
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
			hover = null;
			pointing = false;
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
			onpointerleave={() => { if (!drag) { hover = null; pointing = false; } }}
			ondragover={(event) => event.preventDefault()} ondrop={(event) => event.preventDefault()}>
			<!-- 그림에서 시작한 끌기만 핀이 맡고 여백에서는 터치로 스크롤할 수 있다. -->
			<span class={['absolute touch-none', asking ? 'cursor-progress' : 'cursor-crosshair']} aria-hidden="true"
				style:left={stage.x + '%'} style:top={stage.y + '%'} style:width={stage.w + '%'} style:height={stage.h + '%'}></span>
		</button>
		<p class="sr-only" id="request-pin-keys">방향키로 움직이고 Shift와 방향키로 크기를 바꿉니다. Enter로 확정하고 Escape로 취소합니다.</p>
		<p class="sr-only" role="status">왼쪽 {Math.round(selected.x)}, 위 {Math.round(selected.y)}, 너비 {Math.round(selected.w)}, 높이 {Math.round(selected.h)}</p>
	{/if}
	<div class={['absolute', hidden && 'invisible']} aria-hidden="true" data-request-region
		data-x={selected.x} data-y={selected.y} data-w={selected.w} data-h={selected.h}
		style:left={box.x + '%'} style:top={box.y + '%'} style:width={box.w + '%'} style:height={box.h + '%'}>
		<span class={['absolute inset-0 border-2 border-selected', label === null && 'border-dashed']}></span>
		{#if label !== null || hint !== null}
			<span class={['absolute rounded-sm bg-selected px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap text-background',
				box.y < 8 ? 'top-full mt-1' : 'bottom-full mb-1', box.x > 70 ? 'right-0' : 'left-0']} data-pin-object={label}>{label ?? hint}</span>
		{:else}
			<span class="absolute -top-1.5 -left-1.5 size-3 rounded-full border border-background bg-selected"></span>
		{/if}
		{#if selecting && !under}<span class="absolute -right-1.5 -bottom-1.5 size-3 border border-background bg-selected"></span>{/if}
	</div>
</div>
