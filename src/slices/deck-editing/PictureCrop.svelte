<script module lang="ts">
	/** 새 그림을 넣은 차례. 크기를 읽는 사이에 다른 그림을 넣었으면 앞의 것은 그만둔다. 속성과 무대가 함께 센다 */
	let swaps = 0;
	/** 새 그림을 보이는 창을 닫는다. 나중 그림이 창 없이 들어가도 앞 그림의 창이 남지 않게 한다 */
	let dismiss: (() => void) | undefined;
</script>

<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { Minus, Plus } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import type { EditorView } from './editor.client.ts';
	import { changeProp, sameSelection, type InspectorContext } from './inspector.client.ts';
	import { pointerOf } from './overlay.values.ts';
	import {
		cropBorder, cropOf, dragCorner, isCropped, moveBy, reframe, resetCrop, sameCrop, sameShape, visiblePart, withCrop, zoomTo,
		type Crop, type CropItem, type Part, type Size
	} from './picture-crop.client.ts';

	/** 무대에 넣은 그림만 받는 창에는 여는 단추가 없다. 그때 leave 가 닫은 뒤의 초점을 맡는다 */
	let { context, fields, item, path, wordsLabel, leave }: CropItem & {
		context: Pick<InspectorContext, 'view' | 'actions' | 'resuming' | 'tool'>; leave?(): void;
	} = $props();
	const { view, actions } = $derived(context);
	const id = $props.id();
	const MOVED = '편집하던 칸이 바뀌었습니다. 닫고 다시 여세요.';
	/** 무대가 틀의 크기를 답할 때까지 기다리는 시간 */
	const WAIT_MS = 8000;
	/** 설명을 이어 쓰는 동안에는 틀을 다시 재지 않는다 */
	const PAUSE_MS = 250;

	let open = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let start = $state.raw<EditorView | null>(null);
	/** 창을 열 때의 구도. 그림을 바꾸는 중이면 앞 그림의 구도를 새 그림에 맞춘 것이다 */
	let before = $state.raw<Crop>(resetCrop('fill'));
	let draft = $state.raw<Crop>(resetCrop('fill'));
	/** 새로 넣을 그림. 구도만 고치면 null 이다 */
	let incoming = $state<string | null>(null);
	let words = $state('');
	let size = $state.raw<Size | null>(null);
	const picture = $derived(size && size.w / size.h);
	let frame = $state<number | null>(null);
	let issue = $state('');
	/** 틀을 재는 차례. 전체를 보이던 그림은 무대에서 틀을 채운 뒤에 잰다 */
	let step = $state<'pause' | 'draw' | 'look' | null>(null);
	/** 틀을 잰 때의 설명. 설명이 길어지면 큰 그림의 틀이 낮아진다 */
	let measuredFor = $state('');
	let framed = false;
	let drawnBefore: unknown;
	let worn = false;
	let sought = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let local = $state.raw<{ ref: string; url: string } | null>(null);
	let turn = 0;

	const ref = $derived(incoming ?? String(item[fields.media]));
	const source = $derived(local?.ref === ref ? local.url : '/media/' + ref.slice(6));
	const stale = $derived(open && (!start || !sameSelection(start, view)));
	const ready = $derived(picture !== null && frame !== null);
	const part = $derived<Part>(picture && frame ? visiblePart(draft, picture, frame) : { x: 0, y: 0, w: 1, h: 1 });
	const inset = $derived(`inset(${[part.y, 1 - part.x - part.w, 1 - part.y - part.h, part.x].map((side) => Math.max(0, side) * 100 + '%').join(' ')})`);
	const filled = $derived(draft.fit === 'fill');
	const percent = (value: number) => Math.round(value * 100) + '%';
	const times = $derived(Number(draft.zoom.toFixed(2)) + '배');

	// 저장하기 전에는 서버에 없는 파일이다
	$effect.pre(() => {
		const file = open ? actions.unsent(ref) : undefined;
		if (!file) return;
		const url = URL.createObjectURL(file);
		local = { ref, url };
		return () => { URL.revokeObjectURL(url); local = null; };
	});

	/** 그림의 크기. 읽지 못하면 null 이다 */
	async function sizeOf(target: string): Promise<Size | null> {
		const file = actions.unsent(target);
		const url = file ? URL.createObjectURL(file) : '/media/' + target.slice(6);
		const image = new Image();
		image.src = url;
		try {
			await image.decode();
			const { naturalWidth: w, naturalHeight: h } = image;
			// 폭이나 높이를 적지 않은 SVG 는 비트맵으로 받지 못한다
			const own = await createImageBitmap(image, 0, 0, 1, 1).then((bitmap) => { bitmap.close(); return true; }, () => false);
			return w > 0 && h > 0 ? { w, h, own } : null;
		} catch {
			return null;
		} finally {
			if (file) URL.revokeObjectURL(url);
		}
	}

	function measured(ratio: number | null) {
		clearTimeout(timer);
		step = null;
		if (ratio === null) {
			issue = '그림이 놓이는 자리의 크기를 읽지 못했습니다. 그림이 보이는 장면에서 다시 여세요.';
			return;
		}
		frame = ratio;
		measuredFor = words;
	}
	/** 폭과 높이를 스스로 적은 상자의 높이. 아니면 null 이다 */
	const tall = $derived(typeof item.width === 'number' && typeof item.height === 'number' ? item.height : null);
	/** 설명을 고치면 다시 잰 뒤에야 보이는 결과가 적용할 모습과 같다 */
	const settled = $derived(ready && step === null && (tall !== null || words === measuredFor));
	/** 무대에 물을 그림의 자리. 상자 안의 그림은 칸의 자리를 따로 적지 않아 자식 차례로 묻는다 */
	const place = $derived(tall === null ? { at: pointerOf([...path, fields.media]) } : { at: `1/${Number(path.at(-1)) + 1}/1`, tag: 'img', of: 1 });
	/** 틀의 가로세로 비를 잰다. 상자는 적힌 크기를 쓰되, 덧씌운 폭이 있으면 어느 요소에 걸리는지 무대만 안다 */
	function measure() {
		frame = null;
		const widened = view.segment?.adjust?.some(({ width }) => width !== undefined);
		if (tall !== null && !widened) return measured(Number(item.width) / tall);
		if (tall === null && item.fit !== 'fill') return draw();
		timer = setTimeout(() => measured(null), WAIT_MS);
		look();
	}
	/** 적용할 모습을 무대에 걸어 그린 뒤 틀을 잰다 */
	function draw() {
		clearTimeout(timer);
		timer = setTimeout(() => measured(null), WAIT_MS);
		drawnBefore = view.preview?.result;
		worn = true;
		step = 'draw';
		const next = withCrop(item, resetCrop('fill'));
		if (incoming && fields.words) next[fields.words] = words;
		const failed = changeProp(context, path, next, true);
		if (failed) measured(null);
	}
	/** 상자의 틀은 설명과 상관없다 */
	function reword() {
		if (tall !== null) return;
		clearTimeout(timer);
		issue = '';
		step = 'pause';
		timer = setTimeout(draw, PAUSE_MS);
	}
	function look() {
		step = 'look';
		sought = true;
		context.tool?.seek(place);
	}
	$effect(() => {
		const { preview } = view;
		if (step !== 'draw' || !preview || preview.pending || preview.result === drawnBefore) return;
		untrack(look);
	});
	$effect(() => {
		const picked = context.tool?.picked;
		if (step !== 'look' || !picked) return;
		// 돌린 상자의 둘레는 상자보다 크므로 돌리기 전의 폭을 읽는다
		const w = tall === null ? picked.box.w : picked.width?.now ?? 0, h = tall ?? picked.box.h;
		untrack(() => measured(w > 0 && h > 0 ? w / h : null));
	});
	// 틀과 그림을 모두 알면 처음 보일 구도를 그림 안으로 맞춘다
	$effect(() => {
		if (!picture || !frame || !open || framed) return;
		const p = picture, f = frame;
		framed = true;
		untrack(() => { if (incoming || draft.fit !== 'fill') before = draft = reframe(draft, p, f); });
	});

	async function show(next: string | null) {
		const current = cropOf(item);
		if (!current) return;
		const now = ++turn;
		start = view;
		incoming = next;
		if (next) dismiss = close;
		before = draft = current;
		words = fields.words ? String(item[fields.words]) : '';
		issue = '';
		size = null;
		framed = false;
		open = true;
		measure();
		const read = await sizeOf(next ?? String(item[fields.media]));
		if (now !== turn || !open) return;
		size = read;
		if (!read) issue = '그림의 크기를 읽지 못해 자를 수 없습니다.';
	}
	function close() {
		if (dismiss === close) dismiss = undefined;
		open = false;
		turn++;
		clearTimeout(timer);
		step = null;
		if (worn) actions.cancel();
		worn = false;
		// 자유 배치에서는 상자 도구가 고른 것을 맡는다
		if (sought && tall !== null) context.tool?.clear();
		sought = false;
	}
	onDestroy(close);

	/**
	 * 구도를 정해 둔 자리에 비율이 다른 그림을 넣으면 창에서 먼저 보인다. 맡을 일이 아니면 null 이고, 맡았으면 넣거나 창을 연 뒤에
	 * 끝난다. 넣지 못했으면 까닭을 준다
	 */
	export function swap(next: string): Promise<string> | null {
		forget();
		const now = swaps;
		const current = cropOf(item);
		if (!current || !isCropped(current)) return null;
		const origin = view, was = String(item[fields.media]);
		return Promise.all([sizeOf(was), sizeOf(next)]).then(([old, fresh]) => {
			if (now !== swaps) return '';
			if (!sameSelection(origin, actions.current())) return '그사이 편집 내용이 바뀌어 그림을 바꾸지 않았습니다. 다시 넣으세요.';
			if (old && fresh && sameShape(old, fresh)) return changeProp(context, [...path, fields.media], next);
			void show(next);
			return '';
		});
	}
	/** 크기를 읽는 중이거나 창에서 묻고 있는 앞의 그림을 넣지 않는다 */
	export function forget() {
		swaps++;
		dismiss?.();
	}

	function apply() {
		if (!start || stale || !settled) return;
		const next = withCrop(item, draft);
		if (incoming) next[fields.media] = incoming;
		if (incoming && fields.words) next[fields.words] = words;
		if (!incoming && sameCrop(draft, cropOf(item) ?? draft)) return close();
		issue = changeProp(context, path, next);
		// 확정이 걸어 본 그림을 대신한다
		if (!issue) { worn = false; close(); }
	}

	const change = (next: (picture: number, frame: number) => Crop) => { if (picture && frame) draft = next(picture, frame); };
	const zoom = (value: number) => change((p, f) => zoomTo(draft, value, fields.most, p, f));
	function keys(event: KeyboardEvent) {
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		const by = event.shiftKey ? 0.1 : 0.01;
		const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key] ?? [];
		if (dx !== undefined) change((p, f) => moveBy(draft, dx, dy, p, f));
		else if (event.key === '+' || event.key === '=') zoom(draft.zoom + 0.1);
		else if (event.key === '-' || event.key === '_') zoom(draft.zoom - 0.1);
		else return;
		event.preventDefault();
	}

	type Corner = readonly [1 | -1, 1 | -1];
	const corners: readonly Corner[] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
	let whole = $state<HTMLElement>();
	let hand: { pointer: number; x: number; y: number; from: Crop; corner: Corner | null } | null = null;
	function press(event: PointerEvent, corner: Corner | null) {
		if (hand || event.button !== 0 || !ready) return;
		event.preventDefault();
		event.stopPropagation();
		whole?.setPointerCapture(event.pointerId);
		whole?.querySelector<HTMLElement>('[data-crop-window]')?.focus({ preventScroll: true });
		hand = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: draft, corner };
	}
	function drag(event: PointerEvent) {
		if (hand?.pointer !== event.pointerId || !whole) return;
		const { width, height } = whole.getBoundingClientRect();
		const { from, corner } = hand;
		const dx = (event.clientX - hand.x) / width, dy = (event.clientY - hand.y) / height;
		change((p, f) => corner ? dragCorner(from, corner, dx, dy, fields.most, p, f) : moveBy(from, dx, dy, p, f));
	}
	function drop(event: PointerEvent) {
		if (hand?.pointer === event.pointerId) hand = null;
	}
	function restoreFocus(event: Event) {
		event.preventDefault();
		void tick().then(() => {
			if (open) return;
			if (leave) leave();
			else if (trigger?.isConnected) trigger.focus({ preventScroll: true });
		});
	}
	const touch = '[@media(hover:none)]:min-h-11';
</script>

{#if !leave}
	<Button variant="outline" class={['min-h-8 w-full bg-background hover:bg-accent', touch]} bind:ref={trigger} disabled={!view.writable} onclick={() => void show(null)}>자르기</Button>
{/if}
<Dialog.Root bind:open={() => open, (next) => { if (!next) close(); }}>
	<Dialog.Content onCloseAutoFocus={restoreFocus} showCloseButton={false} data-picture-crop
		class="max-h-[94dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
		<Dialog.Header>
			<Dialog.Title>{incoming ? '바꿀 그림의 구도' : '그림 자르기'}</Dialog.Title>
			<Dialog.Description>
				{incoming ? '앞 그림과 가로세로 비율이 달라 보이는 부분이 바뀝니다. 구도와 설명을 확인하세요.' : '밝은 부분이 슬라이드에 보입니다. 끌어서 옮기고, 모서리나 배율로 크기를 바꾸세요.'}
			</Dialog.Description>
		</Dialog.Header>
		<div class="body -mx-4 min-h-0 overflow-y-auto px-4">
			<div class="grid min-w-0 content-start justify-items-start">
				{#if picture}
					<div bind:this={whole} class="whole" class:ready style:--ratio={picture} role="presentation" data-crop-picture
						onpointerdown={(event) => press(event, null)} onpointermove={drag} onpointerup={drop} onpointercancel={drop}>
						<img class="outside" src={source} alt="" draggable="false" />
						{#if ready}
							<img class="inside" src={source} alt="" draggable="false" style:clip-path={inset} />
							<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
							<div class="window" role="application" tabindex="0" aria-label="보이는 부분" aria-describedby="{id}-keys {id}-place" data-crop-window
								style:left={part.x * 100 + '%'} style:top={part.y * 100 + '%'} style:width={part.w * 100 + '%'} style:height={part.h * 100 + '%'}
								onkeydown={keys}>
								{#each corners as corner (corner.join())}
									<span class="corner" class:right={corner[0] > 0} class:bottom={corner[1] > 0} role="presentation"
										data-crop-corner={corner.join()} onpointerdown={(event) => press(event, corner)}></span>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
				{#if !ready && !issue}<p role="status" class="py-6">그림을 읽는 중입니다.</p>{/if}
			</div>
			<div class="grid min-w-0 content-start gap-3">
				{#if ready}
					<div class="grid gap-1">
						<h3 class="font-semibold">결과</h3>
						<div class="result" class:opacity-50={!settled} aria-busy={!settled} style:--ratio={frame} data-crop-result>
							<img src={source} alt="" class:redrawn={filled && !size?.own} style:object-fit={filled ? 'cover' : 'contain'}
								style:object-view-box={filled && size?.own ? inset : undefined} style:border-image={filled && !size?.own ? cropBorder(inset, source) : undefined} />
						</div>
						<p id="{id}-place" class="text-2xs text-muted-foreground" data-crop-place>
							{filled ? `중심 가로 ${percent(part.x + part.w / 2)} · 세로 ${percent(part.y + part.h / 2)}` : '그림 전체가 보입니다.'}
						</p>
					</div>
					<div class="grid gap-1">
						<label for="{id}-zoom" class="flex justify-between font-semibold">배율 <output class="font-normal tabular-nums">{times}</output></label>
						<div class="flex items-center gap-1">
							<Button variant="outline" size="icon" class="[@media(hover:none)]:size-11" aria-label="작게" disabled={draft.zoom <= 1} onclick={() => zoom(draft.zoom - 0.1)}><Minus aria-hidden="true" /></Button>
							<input id="{id}-zoom" type="range" class="rail" min="1" max={fields.most} step="0.01" value={draft.zoom} aria-valuetext={times}
								oninput={(event) => zoom(event.currentTarget.valueAsNumber)} />
							<Button variant="outline" size="icon" class="[@media(hover:none)]:size-11" aria-label="크게" disabled={draft.zoom >= fields.most} onclick={() => zoom(draft.zoom + 0.1)}><Plus aria-hidden="true" /></Button>
						</div>
					</div>
					<div class="flex flex-wrap gap-2">
						{#if incoming}
							<Button variant="outline" class={touch} aria-pressed={sameCrop(draft, before)} onclick={() => draft = before}>앞 그림의 구도</Button>
						{/if}
						<Button variant="outline" class={touch} disabled={sameCrop(draft, resetCrop(fields.first))} onclick={() => draft = resetCrop(fields.first)}>원래대로</Button>
					</div>
					{#if item.fit !== 'fill' && filled}
						<p class="text-2xs text-muted-foreground">적용하면 그림 맞춤이 ‘채우기’로 바뀝니다.</p>
					{/if}
					{#if incoming && fields.words}
						<Field.Field class="gap-1">
							<Field.Label for="{id}-words">{wordsLabel}</Field.Label>
							<Textarea id="{id}-words" rows={2} bind:value={words} oninput={reword} />
							<Field.Description>새 그림과 맞는지 확인하세요.</Field.Description>
						</Field.Field>
					{/if}
					<p id="{id}-keys" class="keys text-2xs text-muted-foreground">그림을 누른 뒤 화살표 키로 옮기고 +, - 키로 배율을 바꿀 수 있습니다.</p>
				{/if}
			</div>
		</div>
		<div class="grid gap-2">
			{#if stale}<p role="status">{MOVED}</p>{:else if issue}<Field.Error>{issue}</Field.Error>{/if}
			<p class="text-2xs text-muted-foreground" data-crop-notice>HTML이나 ZIP으로 내보내면 잘라 낸 부분도 파일에 남습니다. 공개하면 안 되는 부분은 미리 지운 그림을 넣으세요.</p>
			<Dialog.Footer class="flex-row justify-end">
				<Button variant="outline" class={touch} onclick={close}>취소</Button>
				<Button class={touch} disabled={stale || !settled} onclick={apply}>적용</Button>
			</Dialog.Footer>
		</div>
	</Dialog.Content>
</Dialog.Root>

<style>
	.body { display: grid; align-content: start; gap: 0.75rem; }
	.whole {
		position: relative;
		width: min(100%, 28dvh * var(--ratio));
		aspect-ratio: var(--ratio);
		z-index: 1;
		background: var(--muted);
		user-select: none;
	}
	.whole.ready { cursor: move; touch-action: none; }
	.whole img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
	.outside { filter: brightness(0.4); }
	.window { position: absolute; container-type: size; box-sizing: border-box; outline: 2px solid var(--background); outline-offset: -2px; box-shadow: 0 0 0 1px var(--foreground); }
	.window:focus-visible { outline-color: var(--selected); }
	/* 손잡이는 보이는 네모보다 넓게 잡힌다. 보이는 부분이 작으면 바깥으로 물러나, 가운데 절반은 언제나 옮기는 자리로 남는다 */
	.corner {
		--hit: 28px;
		--in-x: min(20px, 25cqw);
		--in-y: min(20px, 25cqh);
		position: absolute;
		top: calc(var(--in-y) - var(--hit));
		left: calc(var(--in-x) - var(--hit));
		width: var(--hit);
		height: var(--hit);
		cursor: nwse-resize;
	}
	.corner.right { right: calc(var(--in-x) - var(--hit)); left: auto; cursor: nesw-resize; }
	.corner.bottom { top: auto; bottom: calc(var(--in-y) - var(--hit)); cursor: nesw-resize; }
	.corner.right.bottom { cursor: nwse-resize; }
	.corner::before {
		content: '';
		position: absolute;
		right: calc(var(--in-x) - min(12px, 25cqw));
		bottom: calc(var(--in-y) - min(12px, 25cqh));
		box-sizing: border-box;
		width: 12px;
		height: 12px;
		border: 1px solid var(--foreground);
		background: var(--background);
	}
	.corner.right::before { right: auto; left: calc(var(--in-x) - min(12px, 25cqw)); }
	.corner.bottom::before { top: calc(var(--in-y) - min(12px, 25cqh)); bottom: auto; }
	.result {
		width: min(100%, 15dvh * var(--ratio));
		aspect-ratio: var(--ratio);
		overflow: hidden;
		border: 1px solid var(--border);
		background: var(--muted);
	}
	.result img { display: block; width: 100%; height: 100%; }
	/* 보일 부분을 테두리 그림이 그리므로 그림 요소의 내용은 접는다 */
	.result .redrawn { box-sizing: border-box; padding-left: 100%; }
	.rail { min-width: 0; flex: 1; height: 24px; accent-color: var(--selected); }
	@media (hover: none) {
		.corner { --hit: 44px; --in-x: min(28px, 25cqw); --in-y: min(28px, 25cqh); }
		.rail { height: 44px; }
		.keys { display: none; }
	}
	@media (width >= 40rem) {
		.result { width: min(100%, 22dvh * var(--ratio)); }
		.body { grid-template-columns: minmax(0, 1fr) 15rem; gap: 1rem; }
		.whole { width: min(100%, 60dvh * var(--ratio)); }
	}
</style>
