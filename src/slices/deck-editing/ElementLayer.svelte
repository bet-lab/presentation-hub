<!--
	무대 위에서 요소를 고르고 끄는 층. 윤곽선, 손잡이, 붙은 선만 그리고 무대의 문서는 건드리지 않는다.
	- 누르기와 키는 층을 담은 틀에서 함께 받는다. 끄는 포인터는 덮개가 붙잡으므로 손잡이가 사라져도 손을 놓치지 않는다.
	- 손가락은 고른 상자 안에서만 끈다. 그 밖에서는 화면이 스크롤되고, 톡 누르면 고른다.
	- 전환을 보는 동안에는 멈춤점의 자리가 화면과 어긋나므로 그리지도 고르지도 않는다. 고른 요소의 키만 그대로 받는다.
	- 자유 배치에서는 서식 복사 중에만 이 층에서 글을 고른다. 그 밖에는 상자 도구(FreeLayoutTools)가 누르기와 키를 받으므로 아무것도 그리지 않는다.
-->
<script lang="ts">
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { isDouble, isSoon, type PressSpot } from './double-press.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { Drag } from './element-drag.client.ts';
	import type { ElementTool } from './element-tool.svelte.ts';
	import type { BoxJson } from './element-tool.wire.ts';
	import { sceneSpace } from './free-layout.client.ts';
	import { frameZoom } from './preview.client.ts';

	let { view, actions, frame, tool }: EditorPart & { frame: HTMLIFrameElement; tool: ElementTool } = $props();
	type Point = { x: number; y: number };
	/**
	 * 누른 손. at은 누른 자리(장면의 px)이고, tap이면 움직이지 않고 뗄 때 그 자리를 고른다. fixed면 끌어도 옮기지 않고, held는 끌기를 잡은 적이
	 * 있고, soon은 앞의 누르기에 바로 이은 것이다. again은 두 번 누르기라 고르기로 세지 않고, 움직이지 않고 떼면 그 글을 고치러 간다
	 */
	type Press = {
		id: number; kind: Drag['kind']; at: Point; client: Point; tap: boolean; moved: boolean; fixed: boolean; held: boolean; soon: boolean; again: boolean;
	};
	const START_PX = 4;
	const STICK_PX = 5;
	/** 단 경계로 치는 거리(화면 px) */
	const SPLIT_PX = 28;
	const REFUSAL = '슬라이드에 든 글과 그림은 여기서 삭제할 수 없습니다. 내용 칸에서 삭제하세요.';
	const ARROWS = new Map([['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]]);

	let layer = $state<HTMLElement>();
	let near = $state(false);
	/** 포인터가 끌 수 있는 상자 안에 있다 */
	let over = $state(false);
	let press: Press | null = null;
	let last: PressSpot | null = null;
	const layout = $derived(view.preview?.result?.layout);
	/** 앞 그림의 배치와 그때의 구간과 비율 */
	let known = $state.raw<{ layout: NonNullable<typeof layout>; made: string }>();
	const made = $derived(JSON.stringify([view.segment?.id, view.segment?.canvas, view.deck.canvas]));
	const space = $derived(view.segment && sceneSpace(view.deck.canvas, view.segment));
	const free = $derived(view.segment?.scene === 'free-layout');
	const columns = $derived(free ? null : tool.columns);
	const box = $derived(free && !tool.copying ? null : tool.box);
	const awake = $derived(!tool.paused && (!free || tool.copying));
	const shown = $derived(awake && !tool.inTransition);

	// 다시 그리는 동안에도 앞 그림의 배치로 윤곽선을 두고 누른 자리를 셈한다.
	$effect.pre(() => { if (layout) known = { layout, made }; });
	$effect(() => tool.connect(frame));

	/** 장면의 px를 무대 틀에 대한 비율로 적는다. 창 크기가 바뀌어도 새 그림이 올 때까지 어긋나지 않는다 */
	function percent(value: number, axis: 'x' | 'y', isLength = false): string {
		if (!known || !space) return '0';
		const { s, ox, oy, width, height } = known.layout;
		const [inner, outer, size] = axis === 'x' ? [space.ox, ox, width] : [space.oy, oy, height];
		const along = value * space.s * s;
		return `${(isLength ? along : along + inner * s + outer) / size * 100}%`;
	}
	const css = ({ x, y, w, h }: BoxJson) =>
		`left:${percent(x, 'x')};top:${percent(y, 'y')};width:${percent(w, 'x', true)};height:${percent(h, 'y', true)}`;

	/** 누른 자리를 장면의 px로 바꾼다. scale은 장면 1px의 화면 px다 */
	function locate(event: PointerEvent) {
		const bounds = frame.getBoundingClientRect();
		// 구간이나 비율이 달라졌으면 앞 그림의 배치는 맞지 않는다
		const placed = layout ?? (known?.made === made ? known.layout : null);
		if (!placed || !space || !bounds.width || !bounds.height) return null;
		const zoom = frameZoom(bounds.width, placed.width);
		const size = placed.s * space.s;
		return {
			x: ((event.clientX - bounds.left) / zoom - placed.ox - space.ox * placed.s) / size,
			y: ((event.clientY - bounds.top) / zoom - placed.oy - space.oy * placed.s) / size, scale: zoom * size
		};
	}
	const isInside = ({ x, y, w, h }: BoxJson, at: Point) => at.x >= x && at.x <= x + w && at.y >= y && at.y <= y + h;
	const kindOf = (target: EventTarget | null): Drag['kind'] => {
		const handle = target instanceof Element ? target.closest('[data-column-split],[data-element-grip]') : null;
		return !handle ? 'move' : handle.matches('[data-column-split]') ? 'columns' : 'width';
	};

	const parts = () => ({
		root: layer?.parentElement, cover: frame.parentElement?.querySelector<HTMLElement>('[data-slot="covered-frame-cover"]')
	});

	$effect(() => {
		const { root, cover } = parts();
		if (!root || !cover || !shown) return;
		const events = new AbortController();
		const options = { signal: events.signal };

		root.addEventListener('pointerdown', (event) => {
			const at = locate(event);
			if (event.defaultPrevented || !event.isPrimary || event.button !== 0 || press || !at) return;
			const kind = kindOf(event.target);
			// 적던 칸이 먼저 저장하게 초점을 옮긴다. 무대를 누르면 함께 고른 구간은 지금 구간 하나로 준다
			cover.focus({ preventScroll: true });
			event.preventDefault();
			if (actions.current().chosen.length > 1) actions.choose([]);
			const client = { x: event.clientX, y: event.clientY };
			if (tool.copying) {
				// 적용한 직후 손이 조금 움직여도 글이나 상자가 딸려 오지 않게 뗄 때 고른다.
				last = null;
				press = { id: event.pointerId, kind: 'move', at, client, tap: true, soon: false, again: false, fixed: true, moved: false, held: false };
				cover.setPointerCapture(event.pointerId);
				return;
			}
			// 그사이 다른 구간으로 갔으면 두 번 누른 것이 아니다
			const spot = { time: event.timeStamp, ...client, segment: view.segment?.id };
			const soon = isSoon(last, spot), again = isDouble(last, spot);
			last = spot;
			const inside = tool.box !== null && isInside(tool.box, at);
			const isTouch = event.pointerType === 'touch';
			const chooses = kind === 'move' && !again;
			press = {
				id: event.pointerId, kind, at, client, tap: chooses && (inside || isTouch), soon, again: kind === 'move' && again,
				fixed: kind === 'move' && isTouch && !inside, moved: false, held: false
			};
			if (chooses && !press.tap) tool.pick(at, soon);
			cover.setPointerCapture(event.pointerId);
		}, options);

		root.addEventListener('pointermove', (event) => {
			const at = locate(event);
			if (!at) return;
			if (!press) {
				if (event.pointerType === 'touch') return;
				tool.point(at);
				over = !!tool.box && tool.editable && !!tool.picked?.shift && isInside(tool.box, at);
				near = !!columns && Math.abs(at.x - columns.split) * at.scale < SPLIT_PX && at.y >= columns.box.y && at.y <= columns.box.y + columns.box.h;
				return;
			}
			if (press.id !== event.pointerId) return;
			const distance = Math.hypot(event.clientX - press.client.x, event.clientY - press.client.y);
			if (!press.moved && distance < START_PX) return;
			press.moved = true;
			if (press.fixed) return;
			// 누르며 고른 요소를 무대가 재고 나면 그때부터 끈다. 잡은 뒤에 바깥 변경이나 되돌리기가 버린 끌기는 다시 잡지 않는다
			press.held ||= tool.grab(press.kind, STICK_PX / at.scale);
			if (press.held) tool.drag({ x: at.x - press.at.x, y: at.y - press.at.y }, event.shiftKey);
		}, options);

		const lift = (event: PointerEvent, keep: boolean) => {
			if (press?.id !== event.pointerId) return;
			const { moved, tap, at, soon, again } = press;
			press = null;
			if (moved) tool.drop(keep);
			else if (keep && tap) tool.pick(at, soon);
			else if (keep && again) tool.write(at);
		};
		root.addEventListener('pointerup', (event) => lift(event, true), options);
		root.addEventListener('pointercancel', (event) => lift(event, false), options);
		cover.addEventListener('lostpointercapture', (event) => lift(event, false), options);
		root.addEventListener('pointerleave', () => {
			tool.leave();
			near = over = false;
		}, options);
		return () => {
			events.abort();
			press = null;
			near = over = false;
			tool.settle();
			tool.drop(false);
		};
	});

	$effect(() => {
		const { root, cover } = parts();
		if (!root || !cover || !awake) return;
		const events = new AbortController();
		const options = { signal: events.signal };

		root.addEventListener('keydown', (event) => {
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			if (event.target === cover && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
				(event.key === 'Enter' || (tool.copying && event.key === ' '))) {
				event.preventDefault();
				if (!event.repeat) {
					if (event.key === 'Enter') tool.nextText();
					else tool.applyFormat();
				}
				return;
			}
			if (!(tool.holding || kindOf(event.target) === 'columns')) return;
			const arrow = ARROWS.get(event.key);
			if (event.key === 'Escape') {
				if (press?.moved) {
					tool.drop(false);
					press = null;
				} else {
					tool.clear();
					cover.focus({ preventScroll: true });
				}
			} else if (event.metaKey || event.ctrlKey || event.altKey) return;
			else if (event.key === 'Delete' || event.key === 'Backspace') {
				if (!event.repeat) showResult(REFUSAL);
			} else if (arrow && !press) {
				const [x = 0, y = 0] = arrow;
				const step = event.shiftKey ? 10 : 1;
				const kind = kindOf(event.target);
				// 단은 경계의 자리가 아니라 비율로 옮긴다. 한 번이 1%다
				const unit = kind === 'columns' && columns ? (columns.widths[0] + columns.widths[1]) / 100 : 1;
				// 폭과 단 경계는 가로로만 움직인다. 위아래 화살표는 받아서 버린다
				if (kind === 'move' || x) tool.nudge(kind, x * step * unit, y * step);
			} else if (!arrow) return;
			event.preventDefault();
			event.stopPropagation();
		}, options);

		// 모으던 화살표는 다른 키나 누르기가 뜻을 갖기 전에 저장한다. ⌘Z가 그 앞의 편집까지 되돌리지 않는다
		window.addEventListener('keydown', (event) => { if (!ARROWS.has(event.key) && event.key !== 'Shift') tool.settle(); }, { ...options, capture: true });
		window.addEventListener('pointerdown', () => tool.settle(), { ...options, capture: true });
		root.addEventListener('focusout', () => tool.settle(), options);
		return () => events.abort();
	});
	$effect(() => {
		const { cover } = parts();
		if (!cover || !shown) return;
		cover.style.cursor = tool.copying ? 'crosshair' : over ? 'move' : tool.hover ? 'pointer' : '';
		return () => { cover.style.cursor = ''; };
	});
</script>

<div bind:this={layer} class="pointer-events-none absolute inset-0 overflow-hidden" data-element-layer data-picked={!free && tool.holding ? '' : undefined}>
	{#if shown}
		{#if tool.hover && !tool.dragging}<div class="hover absolute" style={css(tool.hover)}></div>{/if}
		{#if box && tool.editable && !tool.copying && tool.picked?.shift}<div class="body absolute" style={css(box)}></div>{/if}
		{#if columns && !tool.copying && tool.editable && (tool.split !== null || near || (tool.picked && !tool.dragging))}
			<button type="button" aria-label="단 경계 옮기기" title="단 경계 옮기기" class="split pointer-events-auto absolute" data-column-split
				style={`left:${percent(tool.split ?? columns.split, 'x')};top:${percent(columns.box.y, 'y')};height:${percent(columns.box.h, 'y', true)}`}></button>
		{/if}
		{#if box}
			<div class="chosen absolute" style={css(box)} data-element-box>
				{#if tool.editable && !tool.copying && tool.picked?.width}
					<button type="button" aria-label="폭 조절" title="폭 조절" class="grip pointer-events-auto absolute" data-element-grip></button>
				{/if}
			</div>
		{/if}
		{#if tool.guides.x !== null}<div class="guide absolute inset-y-0 w-px" style:left={percent(tool.guides.x, 'x')} data-element-guide="x"></div>{/if}
		{#if tool.guides.y !== null}<div class="guide absolute inset-x-0 h-px" style:top={percent(tool.guides.y, 'y')} data-element-guide="y"></div>{/if}
	{/if}
</div>

<style>
	.hover { outline: 1px solid color-mix(in oklch, var(--selected), transparent 35%); outline-offset: 2px; }
	.chosen { outline: 2px solid var(--selected); outline-offset: 2px; }
	.guide { background: var(--destructive); }
	/* 마우스는 덮개가 그대로 받는다. 손가락은 닿은 요소가 스크롤할지를 정하므로 고른 상자만큼 덧댄다 */
	.body { touch-action: none; }
	@media (any-pointer: coarse) { .body { pointer-events: auto; } }
	.split { width: 0.75rem; transform: translateX(-50%); cursor: col-resize; touch-action: none; outline: none; }
	.split::before { content: ''; position: absolute; inset-block: 0; left: 50%; border-left: 1px dashed var(--selected); }
	.split::after {
		content: ''; position: absolute; top: 50%; left: 50%; width: 0.25rem; height: 1.75rem; transform: translate(-50%, -50%);
		border-radius: 0.125rem; background: var(--selected);
	}
	.grip {
		top: 50%; right: -0.5rem; width: 0.625rem; height: 1.5rem; transform: translateY(-50%);
		border: 2px solid var(--selected); border-radius: 0.25rem; background: var(--background); cursor: ew-resize; touch-action: none; outline: none;
	}
	.split:focus-visible::after, .grip:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	/* 보이는 모양은 그대로 두고 손가락이 누르는 자리만 44px로 넓힌다 */
	@media (any-pointer: coarse) {
		.split { width: 2.75rem; }
		.grip::after { content: ''; position: absolute; top: 50%; left: 50%; width: 2.75rem; height: 2.75rem; transform: translate(-50%, -50%); }
	}
</style>
