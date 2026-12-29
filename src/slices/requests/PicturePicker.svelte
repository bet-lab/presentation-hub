<!-- 부모가 여백을 뺀 실제 그림의 크기를 정한다. 덮개는 그림을 가리지 않고 입력과 번호만 맡는다. -->
<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import MarkNumber from './MarkNumber.svelte';
	import { createObjectFinder, type ObjectPick } from './object.client.ts';
	import { markName } from './object.values.ts';
	import type { PreviewPicture, ScenePicture } from './object.wire.ts';
	import { pointDescription } from './point-label.client.ts';
	import type { MarkJson } from './request.wire.ts';

	let { canvas, frame, picture, scene, progress, stop, marks, onpick, onerror, onpending, onchoices, disabled = false }: {
		canvas: { w: number; h: number };
		frame: HTMLIFrameElement | null;
		picture?: PreviewPicture;
		scene?: string;
		progress?: number;
		stop?: number;
		marks: readonly MarkJson[];
		onpick: (place: Omit<MarkJson, 'n'>) => void;
		onerror?: (message: string) => void;
		onpending?: (pending: boolean) => void;
		/** 그림 아래에 별도 자리가 있는 창에서만 좁은 그림의 후보 목록을 받는다. */
		onchoices?: (panel: Snippet | null) => void;
		disabled?: boolean;
	} = $props();

	/** 캔버스의 논리 좌표. 정지 그림에서는 두 축 모두 0~1이다. */
	type Point = { x: number; y: number };
	/** 끌기를 시작한 그림의 실제 크기와 손가락이 닿은 자리다. */
	type Drag = { id: number; from: Point; start: Point; width: number; height: number; ended: PromiseWithResolvers<void> };
	/** 번호를 붙이기 전에 그린 영역에도 같은 단위를 쓴다. */
	type Region = MarkJson['region'];
	/** 겹친 후보 가운데 하나를 고르거나 목록을 닫을 때까지 누른 차례를 보존한다. */
	type Choices = {
		picks: ObjectPick[]; previous: HTMLElement | null; resolve: (pick: ObjectPick | null) => void;
		below: typeof onchoices;
	};

	const changed = '그림이 바뀌었습니다. 다시 골라 주세요.';
	const missing = '그림을 확인하지 못했습니다. 준비된 뒤 다시 골라 주세요.';
	const help = $props.id();
	let surface = $state<HTMLButtonElement>();
	let menu = $state<HTMLDivElement>();
	let choosing = $state.raw<Choices | null>(null);
	let drag: Drag | null = null;
	let live = $state.raw<Region | null>(null);
	let hover = $state.raw<ObjectPick | null>(null);
	let cursor = $state.raw<Point | null>(null);
	let pending = $state(0);
	let finder: ReturnType<typeof createObjectFinder> | undefined;
	let turn = 0, look = 0;
	let applied = Promise.resolve();

	/** 같은 값으로 새 객체를 넘겨도 아직 기다리는 선택은 유지한다. */
	const identity = $derived(JSON.stringify([
		canvas.w, canvas.h, picture?.generation, picture?.document, picture?.segment, picture?.seq, scene, progress, stop
	]));
	const boxes = $derived(marks.map((mark) => ({ mark, at: box(mark.region), text: mark.object?.name === '글' })));
	const outline = $derived(live ? box(live) : hover ? box(hover.region) : null);
	const left = $derived(cursor && cursor.x < canvas.w / 2);
	const words = $derived(hover?.object.name === '글' && outline);
	const above = $derived(words ? words.y + words.h / 2 > 50 : cursor && cursor.y > canvas.h / 2);
	const label = $derived(hover && pointDescription(hover.object, true));

	/** 먼저 받은 선택을 넘기는 중 뒤에 누른 자리가 기다리고 있으면 계속 저장을 막는다. */
	function setPending(count: number) {
		const was = pending > 0;
		pending = count;
		if (was !== (count > 0)) onpending?.(count > 0);
	}

	/** 고르거나 취소하면 입력하던 곳에 초점을 돌려준다. */
	function finish(pick: ObjectPick | null, restore = true) {
		const open = choosing;
		if (!open) return;
		choosing = null;
		open.below?.(null);
		leave();
		if (restore) (open.previous?.isConnected ? open.previous : surface)?.focus({ preventScroll: true });
		open.resolve(pick);
	}

	/** 목록 하나가 그림 폭의 절반을 넘으면 요청 창이 내준 아랫자리에 둔다. */
	async function ask(at: Point, picks: ObjectPick[]) {
		leave();
		const { promise, resolve } = Promise.withResolvers<ObjectPick | null>();
		const active = document.activeElement;
		const previous = active instanceof HTMLElement && active !== document.body ? active : null;
		const below = surface && surface.getBoundingClientRect().width < 2 * 288 ? onchoices : undefined;
		const open = { picks, previous, resolve, below };
		choosing = open;
		below?.(choicesPanel);
		await tick();
		if (choosing === open && menu && surface) {
			if (below) menu.scrollIntoView({ block: 'nearest' });
			else {
				const { width, height } = surface.getBoundingClientRect();
				const place = (at: number, space: number, size: number) =>
					Math.max(4, Math.min(space - size - 4, at + 12 + size <= space ? at + 8 : at - size - 8)) + 'px';
				menu.style.left = place(width * at.x / canvas.w, width, menu.offsetWidth);
				menu.style.top = place(height * at.y / canvas.h, height, menu.offsetHeight);
			}
			menu.querySelector('button')?.focus({ preventScroll: true });
		}
		return promise;
	}

	/** 부모의 대화 상자는 열어 둔 채 목록만 닫는다. */
	function escape(event: KeyboardEvent) {
		if ((!choosing && !drag) || event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		cancel();
		finish(null);
	}

	/** 화면에서 포인터가 떠난 뒤에 온 답은 표시하지 않는다. */
	function leave() {
		look++;
		hover = null;
		cursor = null;
	}

	/** 닫거나 그림이 바뀌면 끌던 자리와 기다리는 선택을 함께 취소한다. */
	function reset() {
		turn++;
		finder?.close();
		finder = undefined;
		applied = Promise.resolve();
		cancel();
		finish(null, false);
		setPending(0);
		leave();
	}

	/** 같은 창이 다른 문서를 읽은 경우에도 이전 물음과 그 답을 모두 버린다. */
	function connect() {
		const interrupted = drag || pending;
		reset();
		if (disabled) return;
		if (interrupted) onerror?.(changed);
		const target: PreviewPicture | ScenePicture | undefined = picture ??
			(stop !== undefined ? { stop, scene, progress } : scene ? { scene, progress: progress ?? 0 } : undefined);
		if (frame && target) finder = createObjectFinder({ frame: () => frame, picture: () => target, canvas: () => canvas });
	}

	$effect(() => {
		const current = frame;
		void identity;
		void disabled;
		untrack(connect);
		current?.addEventListener('load', connect);
		return () => current?.removeEventListener('load', connect);
	});
	onDestroy(reset);

	/** 그림 바깥까지 끌면 가장자리에서 자른다. */
	function point(event: PointerEvent, box: DOMRect): Point {
		return {
			x: canvas.w * Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
			y: canvas.h * Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))
		};
	}

	/** 물체가 없는 자리를 누르면 발표와 같이 작은 영역으로 표시한다. 정지 그림에서는 한 변의 4%다. */
	function spot({ x, y }: Point): Region {
		const size = frame ? 40 : 0.04;
		const w = Math.min(size, canvas.w), h = Math.min(size, canvas.h);
		return { x: Math.min(canvas.w - w, Math.max(0, x - w / 2)), y: Math.min(canvas.h - h, Math.max(0, y - h / 2)), w, h };
	}

	/** 한 축으로만 끌어도 폭과 높이가 양수인 영역을 남긴다. */
	function area(a: Point, b: Point): Region {
		const min = frame ? 1 : 0.002;
		const x = Math.min(a.x, b.x, canvas.w - min), y = Math.min(a.y, b.y, canvas.h - min);
		return { x, y, w: Math.min(canvas.w - x, Math.max(min, Math.abs(a.x - b.x))), h: Math.min(canvas.h - y, Math.max(min, Math.abs(a.y - b.y))) };
	}

	/** 누른 자리마다 바로 묻고, 먼저 답한 물체가 앞 번호를 가져가지 않도록 누른 차례로 넘긴다. */
	function choose(at: Point, region?: Region, touch = false) {
		if (disabled || choosing) return;
		if (!frame && !picture && !scene && stop === undefined && canvas.w === 1 && canvas.h === 1) {
			onpick({ region: region ?? spot(at) });
			return;
		}
		const doc = frame?.contentDocument;
		if (!finder || !doc || !frame?.isConnected) return onerror?.(missing);
		const mine = turn;
		const asked = finder.select(at, region ? 'area' : touch ? 'touch' : 'point');
		setPending(pending + 1);
		applied = applied.then(async () => {
			try {
				const answer = await asked;
				// 앞서 물은 점의 목록이 다음 끌기를 가로막지 않게 한다.
				if (drag && answer && answer.picks.length > 1) await drag.ended.promise;
				if (mine !== turn || disabled) return;
				if (!frame?.isConnected || frame.contentDocument !== doc) return onerror?.(changed);
				if (!answer) return onerror?.(missing);
				if (region) return onpick({ region });
				// 마우스는 그 점에 겹치는 것만 가른다. 빈 곳 가까이에서만 찾은 물체라면 가장 가까운 것을 쓴다.
				const picks = touch ? answer.picks : answer.picks.filter(({ region: { x, y, w, h } }) =>
					x <= at.x && at.x <= x + w && y <= at.y && at.y <= y + h);
				if (picks.length < 2) return onpick(picks[0] ?? answer.picks[0] ?? { region: spot(at) });
				const pick = await ask(at, picks);
				if (!pick || mine !== turn || disabled) return;
				if (!frame?.isConnected || frame.contentDocument !== doc) return onerror?.(changed);
				onpick(pick);
			} finally {
				if (mine === turn) setPending(pending - 1);
			}
		});
	}

	/** 가리키던 자리를 떠났거나 다른 곳을 가리켰으면 뒤늦은 윤곽은 보이지 않는다. */
	function show(at: Point) {
		const mine = ++look;
		cursor = at;
		void finder?.find(at).then((found) => {
			if (mine === look) hover = found;
		});
	}

	/** 처음 누른 점을 잡아 둔다. 입력 칸의 초점과 글을 넣을 자리는 보존한다. */
	function down(event: PointerEvent) {
		if (!surface || disabled || drag || event.button !== 0 || !event.isPrimary) return;
		const box = surface.getBoundingClientRect();
		if (!box.width || !box.height) return;
		event.preventDefault();
		if (choosing) return finish(null);
		leave();
		surface.setPointerCapture(event.pointerId);
		drag = {
			id: event.pointerId, from: { x: event.clientX, y: event.clientY }, start: point(event, box),
			width: box.width, height: box.height, ended: Promise.withResolvers<void>()
		};
		setPending(pending + 1);
	}

	/** 손을 뗀 순간까지 4 화면 px 미만으로 움직이면 누르기로 본다. */
	function move(event: PointerEvent) {
		if (!surface || disabled || choosing || !event.isPrimary) return;
		const box = surface.getBoundingClientRect();
		if (!drag) {
			if (event.type === 'pointermove' && event.pointerType !== 'touch' && box.width && box.height) show(point(event, box));
			return;
		}
		if (event.pointerId !== drag.id) return;
		const { start, from, width, height } = drag;
		if (width !== box.width || height !== box.height) {
			cancel();
			return onerror?.(changed);
		}
		if (live || Math.hypot(event.clientX - from.x, event.clientY - from.y) >= 4) live = area(start, point(event, box));
		if (event.type === 'pointerup') {
			try {
				choose(start, live ?? undefined, event.pointerType === 'touch');
			} finally {
				cancel();
			}
		}
	}

	/** 끌다가 손을 놓치거나 창이 초점을 잃어도 번호를 붙이지 않는다. */
	function cancel(event?: PointerEvent) {
		if (!drag || event && event.pointerId !== drag.id) return;
		const { id, ended } = drag;
		drag = null;
		live = null;
		if (surface?.hasPointerCapture(id)) surface.releasePointerCapture(id);
		ended.resolve();
		setPending(pending - 1);
	}

	/** 방향키는 그림의 1%씩, Shift와 함께 누르면 0.1%씩 움직인다. 기본 단추 동작으로 확정한다. */
	function keys(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
		const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
		const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
		if ((!dx && !dy) || drag) return;
		event.preventDefault();
		event.stopPropagation();
		const step = event.shiftKey ? 0.001 : 0.01;
		const { w, h } = canvas;
		show({
			x: Math.max(0, Math.min(w, (cursor?.x ?? w / 2) + dx * w * step)),
			y: Math.max(0, Math.min(h, (cursor?.y ?? h / 2) + dy * h * step))
		});
	}

	/** 덮개 크기가 달라져도 그림에 대한 비율은 같다. */
	function box({ x, y, w, h }: Region) {
		return { x: x * 100 / canvas.w, y: y * 100 / canvas.h, w: w * 100 / canvas.w, h: h * 100 / canvas.h };
	}
</script>

<svelte:window onblur={() => { cancel(); leave(); }} onkeydowncapture={escape} />

<div class="pointer-events-none absolute inset-0 z-2 overflow-hidden select-none [container-type:size]" data-picture-picker aria-busy={pending > 0}>
	{#if !disabled}
		<button type="button" aria-label="그림에서 가리킬 곳 선택" aria-describedby={help} data-picture-input
			class={['group pointer-events-auto absolute inset-0 touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
				pending ? 'cursor-progress' : 'cursor-crosshair']}
			bind:this={surface} onpointerdown={down} onpointermove={move} onpointerup={move} onpointercancel={cancel}
			onlostpointercapture={cancel} onpointerleave={leave} onblur={leave} onkeydown={keys}
			onclick={(event) => {
				event.stopPropagation();
				if (!event.detail) choose(cursor ?? { x: canvas.w / 2, y: canvas.h / 2 });
			}}>
			{#if cursor}
				<span class="absolute hidden size-2 -translate-1/2 rounded-full bg-selected ring-1 ring-background group-focus-visible:block"
					style:left={cursor.x * 100 / canvas.w + '%'} style:top={cursor.y * 100 / canvas.h + '%'}></span>
			{/if}
		</button>
		<span class="sr-only" id={help}>방향키로 위치를 옮기고 Enter로 고릅니다. Shift와 방향키로 조금씩 옮깁니다.</span>
	{/if}
	{#each boxes as { mark, at, text } (mark.n)}
		<span class={['absolute', !text && 'border-2 border-selected', !mark.object && 'border-dashed']} aria-hidden="true" data-picture-mark={mark.n}
			style:left={at.x + '%'} style:top={at.y + '%'} style:width={at.w + '%'} style:height={at.h + '%'}>
			{#if text}{@render textFrame(at)}{/if}
			<MarkNumber label={markName(mark.n)} {at} {text} />
		</span>
	{/each}
	{#if outline}
		<span class={['absolute', !words && 'border-2 border-selected', live && 'border-dashed bg-selected/10']} aria-hidden="true"
			data-picture-outline style:left={outline.x + '%'} style:top={outline.y + '%'} style:width={outline.w + '%'} style:height={outline.h + '%'}>
			{#if words}{@render textFrame(words)}{/if}
		</span>
	{/if}
	{#if hover && cursor && label}
		<span class={['absolute max-w-4/5 truncate rounded-sm bg-selected px-1.5 py-0.5 text-2xs font-medium text-background', above ? 'mb-3' : 'mt-3']}
			style:left={left ? Math.min(20, cursor.x * 100 / canvas.w) + '%' : undefined}
			style:right={left ? undefined : Math.min(20, 100 - cursor.x * 100 / canvas.w) + '%'}
			style:bottom={above ? (100 - (words ? words.y : cursor.y * 100 / canvas.h)) + '%' : undefined}
			style:top={above ? undefined : (words ? words.y + words.h : cursor.y * 100 / canvas.h) + '%'}
			data-picture-hover>{label}</span>
	{/if}
	{#if !choosing?.below}{@render choicesPanel()}{/if}
</div>

{#snippet textFrame(at: Region)}
	<!-- 글의 좌표는 그대로 두고 2px 여백과 2px 선을 그림 안에서만 펼친다. -->
	<span class="absolute border-2 border-selected" data-picture-text-frame
		style:left={`max(-4px, ${-at.x}cqw)`} style:right={`max(-4px, ${at.x + at.w - 100}cqw)`}
		style:top={`max(-4px, ${-at.y}cqh)`} style:bottom={`max(-4px, ${at.y + at.h - 100}cqh)`}></span>
{/snippet}

{#snippet choicesPanel()}
	{#if choosing}
		<div role="group" aria-label="가리킬 대상 선택" data-picture-choices bind:this={menu}
			class={['pointer-events-auto rounded-md border bg-background p-1 text-foreground',
				choosing.below ? 'w-full' : 'absolute max-h-[calc(100%-0.5rem)] w-72 max-w-[calc(100%-0.5rem)] overflow-y-auto overscroll-contain shadow-md']}
			onfocusout={(event) => {
				if (event.relatedTarget instanceof Node && !menu?.contains(event.relatedTarget)) finish(null, false);
			}}>
			<div class={choosing.below && 'max-h-[max(5.5rem,18dvh)] overflow-y-auto overscroll-contain'}>
				{#each choosing.picks as pick, i (i)}
					<button type="button" data-picture-candidate={i + 1}
						class="block w-full rounded-sm px-2 py-1.5 text-left text-xs wrap-anywhere hover:bg-muted focus:bg-muted focus-visible:outline-ring pointer-coarse:min-h-11"
						onfocus={() => hover = pick} onpointerenter={() => hover = pick}
						onclick={(event) => { event.stopPropagation(); finish(pick); }}>
						{pointDescription(pick.object, true)}
					</button>
				{/each}
			</div>
			<button type="button" data-picture-cancel
				class="w-full rounded-sm px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted focus-visible:outline-ring pointer-coarse:min-h-11"
				onclick={(event) => { event.stopPropagation(); finish(null); }}>선택 취소</button>
		</div>
	{/if}
{/snippet}
