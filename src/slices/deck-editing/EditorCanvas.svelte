<script lang="ts">
	import { AtSign, List, Pointer } from '@lucide/svelte';
	import { copySlides } from './editor-tab.svelte.ts';
	import type { PinPanel } from './editor-pins.svelte.ts';
	import { flushSync, tick, untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import CoveredFrame from '$hub-ui/parts/CoveredFrame.svelte';
	import type { BoxPick, EditorView } from './editor.client.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { JsonValue } from './format.wire.ts';
	import { layered } from './segment-list.client.ts';
	import { sameItem, sameValue, type FieldPath } from './inspector.client.ts';
	import type { DeckSaveState } from './save.client.ts';
	import EditorConflict from './EditorConflict.svelte';
	import SceneBrowser from './SceneBrowser.svelte';
	import Timeline from './Timeline.svelte';
	import ElementLayer from './ElementLayer.svelte';
	import type { ElementTool } from './element-tool.svelte.ts';
	import FreeLayoutTools from './FreeLayoutTools.svelte';
	import type { GroupAction } from './box-groups.client.ts';
	import { heldBoxes, type HeldBoxes } from './box-choice.client.ts';
	import { drawing, scenePoint } from './free-layout-input.client.ts';
	import { sceneSpace } from './free-layout.client.ts';
	import { closedToPictures, createPictureInsert, fileProblem, pictureSpot } from './picture-insert.client.ts';
	import { cropAt } from './picture-cells.client.ts';
	import type { PictureTurns, Show } from './picture-turns.client.ts';
	import PictureDrop from './PictureDrop.svelte';
	import { shelf } from './picture-shelf.svelte.ts';
	import SegmentTurns from './SegmentTurns.svelte';
	import SlidePicture from './SlidePicture.svelte';
	import { pointerOf } from './overlay.values.ts';
	import PictureCrop from './PictureCrop.svelte';
	import type { PreviewTargetJson } from './preview.client.ts';
	import { lookOwner, nearShots, shotOf, undrawable, usedTake } from './take-view.client.ts';
	import { previewFilm } from './take-film.client.ts';
	import TakePlayer from './TakePlayer.svelte';
	import TakeStrip from './TakeStrip.svelte';

	let { session, view, playing, play, save, offline, pins, tool, turns, stacked, insert, bring, previewing = $bindable(false), picked = $bindable(), interactive = $bindable(false),
		scrubbing = $bindable(false), layoutBusy = $bindable(false) }: {
		pins: PinPanel;
		tool: ElementTool;
		turns: PictureTurns;
		interactive?: boolean;
		scrubbing?: boolean;
		layoutBusy?: boolean;
		session: EditorSession;
		view: EditorView;
		/** 재생하는 동안 무대가 지나는 자리 */
		playing: PreviewTargetJson | null;
		/** 재생을 시작하거나 멈춘다 */
		play(): void;
		save: DeckSaveState;
		offline: boolean;
		/** 칸을 위아래로 쌓은 좁은 화면이다 */
		stacked: boolean;
		insert(): void;
		previewing?: boolean;
		picked: BoxPick | null;
		/** 다른 덱에서 가져오는 창을 연다 */
		bring(opener: HTMLElement): void;
	} = $props();
	let frame = $state<HTMLIFrameElement | null>(null);
	let timeline = $state<ReturnType<typeof Timeline>>();
	let layoutTools = $state<ReturnType<typeof FreeLayoutTools>>();
	const segment = $derived(view.segment);
	const index = $derived(view.deck.segments.findIndex((row) => row === segment));
	const warnings = $derived(view.warnings.filter((issue) => issue.path.startsWith('/segments/' + index + '/')));
	const size = $derived(view.deck.canvas);
	const result = $derived(view.preview?.result);

	let trigger = $state<HTMLButtonElement | null>(null);
	const blocked = $derived(pins.active || interactive);
	/** 지나는 자리는 프레임마다 바뀐다. 도구는 재생하는지만 본다 */
	const running = $derived(playing !== null);
	// 후보는 편집 이력과 저장 대기열 밖에 둔다. 다른 장으로 이동하거나 덱이 바뀌면 버린다.
	let choice = $state.raw<{ id: string; source: EditorView['segment'] }>();
	const candidate = $derived(choice && choice.source === segment && view.writable && !blocked && !running && !view.peek ? choice.id : undefined);
	const film = $derived(candidate && segment ? previewFilm(view, segment, candidate) : undefined);
	$effect(() => {
		previewing = !!candidate;
		if (choice && !candidate) choice = undefined;
	});
	function choose(id?: string) {
		choice = id && id !== take ? { id, source: segment } : undefined;
	}
	export function browse(step: -1 | 0 | 1) {
		if (!step) return choose();
		if (!segment?.takes || !view.writable || blocked) return;
		const rows = segment.takes.filter((row) => !undrawable(view, segment, row));
		const at = rows.findIndex((row) => row.id === (candidate ?? take));
		if (rows.length) choose(rows[(at + step + rows.length) % rows.length].id);
	}
	/**
	 * 상자 도구가 입력을 놓은 동안 무엇을 끝내야 상자를 고칠 수 있는지. 비었으면 도구가 붙어 있다. 도구를 내리는 조건은 여기에만 더한다. 상자를 고치는
	 * 단축키와 고른 번호를 맞춰 보는 일이 모두 이 값을 본다
	 */
	const away = $derived(pins.active ? '요청을 보내거나 취소한 뒤' : interactive ? '직접 조작을 끝낸 뒤' : candidate ? '버전 미리보기를 끝낸 뒤' :
		running ? '재생을 멈춘 뒤' : tool.copying ? '서식 복사를 끝낸 뒤' : '');
	/** 자유 배치에서 상자 도구가 마지막에 고른 상자 */
	let box = $state<number | null>(null);
	/** 지금 자리에 보이지 않는 것까지 고른 상자 */
	let held = $state.raw<HeldBoxes | null>(null);

	/**
	 * 고른 번호가 가리키던 버전과 목록. 버전이 바뀌거나, 상자 도구가 내려가 있거나 다른 슬라이드를 보는 사이에 목록이 바뀌었으면 번호를 버린다.
	 * 남겨 두면 도구가 다시 뜰 때 그 번호에 온 다른 상자를 고른다. 도구가 보고 있는 동안의 변화는 도구가 맞춰 본다. 무대에서 고른 held는 쓸 때마다 heldBoxes가 견준다.
	 */
	let known: { picked: BoxPick; owner: string; items: JsonValue[]; tools: boolean; outside?: number } | null = null;
	$effect.pre(() => {
		const now = picked;
		// 지난 판의 목록과는 견주지 않는다. 돌아오면 그 전의 목록과 견준다
		if (view.peek && known && known.picked === now) {
			if (segment?.id !== now.segment) known = { ...known, tools: false };
			return;
		}
		const home = view.deck.segments.find(({ id }) => id === now?.segment) ?? null;
		const items = Array.isArray(home?.props.boxes) ? home.props.boxes : [];
		const owner = lookOwner(home), tools = !away && segment?.id === now?.segment;
		const same = known?.outside === view.outside ? sameItem : sameValue;
		const other = now && known?.picked === now && (known.owner !== owner ||
			(!(known.tools && tools) && ![now.index, ...now.others ?? []].every((index) => same(known?.items ?? [], items, index))));
		known = now && !other ? { picked: now, owner, items, tools, outside: view.outside } : null;
		if (other) picked = null;
	});

	// 버전을 바꾸면 장면이 통째로 바뀌어 무대가 잠깐 빈다. 새로 그릴 때까지 그 버전의 그림으로 덮는다.
	const take = $derived(usedTake(segment)?.id);
	const beat = $derived(view.target && 'beat' in view.target ? view.target.beat : 0);
	const cover = $derived(segment && take ? shotOf(view, segment, null, beat) : null);
	let drawn = $state.raw<{ segment?: string; take?: string }>({});
	$effect.pre(() => {
		if (view.preview && !view.preview.pending) drawn = { segment: segment?.id, take };
	});
	const swapping = $derived(!!take && !!view.preview?.pending && drawn.segment === segment?.id && drawn.take !== take &&
		!!cover && shelf.get(cover.key) !== undefined);
	/** 버전을 바꾸면 보일 그림을 미리 받는다. 이름과 주소가 그대로면 다시 청하지 않는다 */
	const near = $derived(segment?.takes ? nearShots(view, segment, beat) : []);
	const wanted = $derived(near.map(({ key, url }) => key + ' ' + url).join('\n'));
	$effect(() => {
		void wanted;
		const leave = untrack(() => near).map((shot) => shelf.want(shot, 'next'));
		return () => { for (const drop of leave) drop(); };
	});

	$effect(() => {
		const next = view, paused = !!candidate || blocked || scrubbing || running || !!view.peek;
		// 글꼴과 크기는 한 상자의 것이라, 여럿을 골랐으면 고른 요소로 열지 않는다
		const chosen = held && held.indexes.length > 1 ? null : box;
		untrack(() => tool.sync(next, paused, chosen));
	});

	let wrap = $state<HTMLElement>();
	const closed = $derived(closedToPictures(view, { pinning: pins.active, interactive, playing: running, previewing: !!candidate }));
	const place = $derived(tool.picked?.place ?? null);
	const spot = $derived(pictureSpot(view, place));
	/** 놓은 자리를 그림에서 읽을 수 없는 동안에는 상자를 만들지 않는다. 붙이는 것은 자리를 묻지 않는다 */
	const adrift = $derived(typeof spot === 'string' || spot.kind !== 'box' || drawing(view) ? '' : view.target && 't' in view.target ?
		'전환을 보는 중에는 놓을 자리를 알 수 없습니다. 멈춤 지점으로 옮긴 뒤 놓으세요.' : '화면을 그리는 중입니다. 그림이 보인 뒤 다시 놓으세요.');
	/** 새 그림의 구도를 정할 칸. 속성이 보이지 않아도 여기의 자르기 창이 받는다 */
	let cutting = $state('');
	const crop = $derived(cutting ? cropAt(view, cutting) : null);
	let cutter = $state<ReturnType<typeof PictureCrop>>();
	const toCover = () => wrap?.querySelector<HTMLElement>('[data-slot="covered-frame-cover"]')?.focus({ preventScroll: true });
	export const closedToPicture = () => closed;
	/** 차례가 확인한 편집에서 창이 열리도록 화면을 바로 맞춘다 */
	export function askCrop(path: FieldPath, ref: string, show: Show) {
		flushSync(() => { cutting = pointerOf(path); });
		void cutter?.show(ref, show);
		return !!cutter;
	}
	const pictures = untrack(() => createPictureInsert(session.actions, {
		closed: () => closed, picked: () => place, box: () => box,
		choose: (index) => chooseBoxes([index])
	}, turns));
	/** 무대나 속성의 목록에서 고른 상자들. 지난 판을 보는 동안에는 없다 */
	export function pickedBoxes() {
		return segment?.scene === 'free-layout' && !view.peek ? heldBoxes(held, segment, view.outside) : [];
	}
	export const groupBoxes = (how: GroupAction) => layoutTools?.group(how);
	export const boxesLocked = () => away;
	/** 상자 도구가 내려가 있는 자유 배치다. 무대에서 누른 키를 구간의 것으로 읽지 않는다 */
	export const boxesParked = () => segment?.scene === 'free-layout' && !!away;
	/** 새로 놓은 상자들을 무대에서 고르고, 속성에는 맨 위의 것을 연다 */
	export function chooseBoxes(indexes: number[]) {
		const index = indexes.at(-1);
		if (index === undefined) layoutTools?.clear();
		else if (segment) picked = { segment: segment.id, index, others: indexes.slice(0, -1), by: 'list' };
	}
	/** 붙여넣은 그림 파일을 넣는다. 넣을 수 없으면 까닭을 알린다 */
	export const addPictures = (files: File[]) => pictures.put(files);
	/** 놓은 자리는 누를 때 보이던 그림에서 읽는다. 쓰던 칸을 먼저 확정하면 그림이 바뀐다 */
	function dropPictures(event: DragEvent, files: File[]) {
		const drawn = drawing(view);
		const at = frame && segment && drawn && scenePoint(frame, drawn.layout, sceneSpace(size, segment), event);
		toCover();
		if (at || typeof spot === 'string' || spot.kind !== 'box') pictures.put(files, at || undefined);
		else session.actions.notify('놓은 자리를 알 수 없어 그림을 넣지 않았습니다. 다시 놓으세요.');
	}

	// 상호작용 중에는 플레이어 문서로 초점이 넘어간다. 두 문서에서 같은 종료 키를 받는다.
	$effect(() => {
		if (!interactive) return;
		const player = frame?.contentWindow;
		if (!player || !result) {
			interactive = false;
			return;
		}
		function exit(event: KeyboardEvent) {
			if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			if (document.querySelector(':is([role="dialog"],[role="menu"]):not([data-state="closed"])')) return;
			event.preventDefault();
			event.stopPropagation();
			interactive = false;
			void tick().then(() => trigger?.focus());
		}
		window.addEventListener('keydown', exit);
		player.addEventListener('keydown', exit);
		return () => {
			window.removeEventListener('keydown', exit);
			player.removeEventListener('keydown', exit);
		};
	});

	$effect(() => {
		if (!tool.copying) return;
		function cancel(event: KeyboardEvent) {
			if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			if (event.target instanceof Element && layered(event.target)) return;
			event.preventDefault();
			event.stopPropagation();
			tool.cancelFormat();
		}
		window.addEventListener('keydown', cancel, true);
		return () => window.removeEventListener('keydown', cancel, true);
	});

	export function addBeat() {
		timeline?.addBeat();
	}

	$effect(() => {
		const node = frame;
		const editor = session;
		if (!node) return;
		return untrack(() => editor.connect(node));
	});
</script>

<section class="flex min-w-0 flex-col bg-canvas" aria-label="슬라이드 편집" data-editor-stage>
	<div class={['stage-title flex flex-wrap items-center justify-between gap-1 border-b bg-background px-3 py-2',
		stacked && '@max-[26rem]:px-1', { stacked, pinning: stacked && pins.active }]}>
		<h2 class={['font-semibold', stacked && segment && '@max-[32rem]:sr-only']}>슬라이드</h2>
		{#if segment}
			<SegmentTurns {view} actions={session.actions} disabled={pins.active} />
			<div class={['actions flex flex-wrap items-center gap-1', stacked && '@max-[23rem]:gap-0']}>
				{#if stacked}
					<Button class="edit-action" variant="ghost" size="icon-sm" aria-label="목록" title="목록" disabled={pins.active} onclick={(event) => {
						const search = event.currentTarget.closest('[data-deck-editor]')?.querySelector<HTMLInputElement>('[data-editor-list] input[type="search"]');
						search?.focus({ preventScroll: true });
						search?.closest('[data-editor-list]')?.scrollIntoView({ block: 'start' });
					}}><List aria-hidden="true" /></Button>
					<Button class="edit-action" variant="ghost" size="sm" aria-label="슬라이드 추가 창 열기" onclick={insert} disabled={pins.active || !view.writable || !!candidate}>
						<span class="long @max-[29rem]:hidden">슬라이드</span>추가
					</Button>
				{/if}
				{#if !candidate}{@render pins.tools()}{/if}
				<Button bind:ref={trigger} variant={interactive ? 'secondary' : 'ghost'} size="icon-sm" class="edit-action disabled:pointer-events-auto"
					aria-label={interactive ? '직접 조작 끝내기' : '직접 조작'} title={interactive ? '직접 조작 끝내기 (Esc)' : '직접 조작'} aria-pressed={interactive}
					disabled={!!candidate || !result || pins.active || scrubbing || layoutBusy} onclick={() => interactive = !interactive}>
					<Pointer aria-hidden="true" />
				</Button>
				<Button variant="ghost" size="icon-sm" class="edit-action copy disabled:pointer-events-auto" aria-label="에이전트용 주소 복사" title="에이전트용 주소 복사"
					disabled={!!view.peek || pins.active} onclick={() => copySlides(session.actions)}><AtSign aria-hidden="true" /></Button>
			</div>
		{/if}
	</div>
	{#if tool.copying}
		<div data-copy-format class="flex shrink-0 items-center gap-2 bg-muted px-3 py-1">
			<p role="status" class="min-w-0 grow">
				서식을 적용할 글을 누르세요.
				<span class="text-muted-foreground [@media(hover:none)]:hidden">무대에서 Enter로 선택, Space로 적용, Esc로 취소</span>
				{#if tool.picked?.letters}<span class="sr-only">{tool.picked.text}</span>{/if}
			</p>
			<Button size="sm" variant="outline" class="[@media(hover:none)]:size-11" onclick={tool.cancelFormat}>취소</Button>
		</div>
	{/if}
	<div class="stage-body">
		<EditorConflict {save} {session} {offline} />
		{#if segment}
			{#each warnings as warning (warning)}
				<p role="status" class="mb-2 text-warning">{warning.message}</p>
			{/each}
			<div class={['room', { stacked }]} style:--ratio={size.w / size.h}>
				<div class="slide relative overflow-hidden border border-stage-line" data-canvas-wrap bind:this={wrap}>
					{#key view.generation.id}
						<!-- 비율 상자의 테두리를 뺀 뒤 두 덮개와 그림이 같은 원점과 높이를 쓴다. -->
						<div class="relative size-full">
							<div class="absolute inset-0" inert={pins.active || !!candidate}>
								<CoveredFrame
									{interactive}
									bind:frame
									src={view.generation.player}
									title={view.deck.title}
									label="편집 화면"
									class="size-full"
									frameData={{ 'data-drawn-stop': result?.at.toString(), 'data-drawn-segment': result?.segment }}
								/>
								{#if frame}<ElementLayer {view} actions={session.actions} {frame} {tool} />{/if}
								{#if cover && segment}
									{#key segment.id}
										<div class="cover pointer-events-none absolute inset-0" class:invisible={!swapping} data-swapping={swapping || undefined}>
											<SlidePicture shot={cover} canvas={size} />
										</div>
									{/key}
								{/if}
							</div>
							{#if playing && !candidate}
								<!-- 재생하는 동안 무대를 누르면 요소를 고르지 않고 멈춘다. 키보드는 타임라인의 단추와 P, Esc를 쓴다 -->
								<button type="button" class="absolute inset-0" tabindex="-1" aria-hidden="true" data-stop-playing onclick={() => session.pause()}></button>
							{:else if candidate}
								<div class="absolute inset-0 bg-background" data-take-preview={candidate}>
									{#if film?.deck}
										<TakePlayer generation={view.generation} deck={film.deck} slide={segment.id} at={film.first + Math.min(beat, film.beats)}
											title={'버전 미리보기 · ' + film.take?.name} onstop={() => undefined} />
									{:else}<p role="status">미리보기를 열 수 없습니다.</p>{/if}
								</div>
							{:else if !interactive}{@render pins.overlay(frame)}{/if}
						</div>
					{/key}
					<PictureDrop host={wrap} player={interactive ? frame?.contentDocument?.documentElement : null} closed={closed || adrift} making={typeof spot !== 'string' && spot.kind === 'box'}
						problem={(files) => fileProblem(files, session.actions.formats, true) || (typeof spot === 'string' ? spot : '')} drop={dropPictures} refuse={session.actions.notify} />
				</div>
			</div>
			{#if crop}<PictureCrop bind:this={cutter} context={{ view, actions: session.actions, tool, turns }} {...crop} leave={toCover} />{/if}
			{#if view.preview?.error}
				<div role="status" class="mt-2 flex flex-wrap items-center gap-2 text-warning">
					{view.preview.error}
					<Button variant="outline" size="sm" onclick={() => session.retryPreview()}>화면 다시 그리기</Button>
				</div>
			{/if}
		{:else if view.peek}
			<p class="text-center text-muted-foreground">그때의 덱에는 슬라이드가 없습니다.</p>
		{:else}
			<SceneBrowser {view} actions={session.actions} several={bring} />
		{/if}
	</div>
	{#if segment}
		<!-- 터치 한 열에서는 잠긴 도구를 접어 그림 바로 아래에 요청 칸을 둔다. -->
		<div inert={blocked} class={['shrink-0', stacked && pins.pointing && '[@media(hover:none)]:hidden']}>
			{#if !candidate && frame && segment.scene === 'free-layout'}
				<div class="border-t bg-background px-3 py-2 @max-[22rem]:px-1">
					<FreeLayoutTools bind:this={layoutTools} blocked={!!away} bind:busy={layoutBusy} {view} actions={session.actions} {frame} bind:picked bind:box bind:held
						write={(index) => tool.go('/boxes/' + index + '/text')} />
				</div>
			{/if}
			<TakeStrip {view} actions={session.actions} {segment} {candidate} {choose} flush={session.saving.flush} />
			<div inert={!!candidate}><Timeline {view} {playing} {play} pause={session.pause} actions={session.actions} {stacked} bind:this={timeline} bind:scrubbing /></div>
		</div>
	{/if}
</section>

<style>
	section { container-type: inline-size; flex: 1 1 0; min-height: 0; }
	/* 알림과 슬라이드를 무대의 칸에 바로 세운다. 남는 높이는 위아래가 나눠 갖고, 모자라면 슬라이드만 줄어든다. */
	.stage-body { display: contents; }
	.stage-body::before, .stage-body::after { content: ''; flex: 1 0 0.75rem; }
	.stage-body > :global(*) { width: calc(100% - 1.5rem); margin-inline: auto; }
	/* 폭을 다 쓰는 슬라이드의 높이를 바라되, 칸이 낮으면 그 높이에 맞춘 폭으로 그린다. 아주 낮은 창에서는 스크롤한다. */
	.room { display: grid; min-height: 11rem; aspect-ratio: var(--ratio); container-type: size; place-content: center; }
	/* 가로로 펼쳤을 때도 머리줄과 그림을 함께 볼 수 있게 한다. */
	.room.stacked {
		--above: calc(var(--spacing-bar) + var(--editor-bar) + 5rem);
		max-height: calc(100dvh - var(--above));
	}
	@media (hover: none) {
		/* 좁은 화면에서는 단추 크기를 유지하고 요청을 쓰는 동안 잠긴 편집 도구를 접는다. */
		.stage-title :global(button) { min-width: calc(var(--spacing) * 11); min-height: calc(var(--spacing) * 11); }
		@container (width < 34rem) {
			.long, .stage-title.pinning :global(.edit-action) { display: none; }
			.stage-title.pinning :global(.turns .count) { display: inline; }
		}
		@container (width < 26rem) {
			.stage-title.stacked :global(.copy) { display: none; }
		}
		@container (width < 27rem) {
			.actions { gap: 0; }
			/* 320px에서도 일곱 단추가 한 줄에 들도록 묶음 사이 여백을 추가와 가리켜 적기 사이로 옮긴다. */
			.stage-title.stacked:not(.pinning) { column-gap: 0; }
			.stage-title.stacked:not(.pinning) :global([data-pin-tools]) { margin-inline-start: var(--spacing); }
		}
		/* 번호에서 그림으로 돌아올 때도 두 머리줄과 도구 자리를 남긴다. 아주 낮은 창에서는 그림을 우선한다. */
		.room.stacked .slide { scroll-margin-top: min(var(--above), 100dvh - 100cqh); }
	}
	.slide { width: min(100cqw, 100cqh * var(--ratio)); aspect-ratio: var(--ratio); }
	.cover :global([data-picture]) { height: 100%; border: 0; }
</style>
