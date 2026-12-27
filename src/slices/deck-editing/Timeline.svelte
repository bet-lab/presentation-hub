<script lang="ts">
	/** 진행도와 전환은 자리만 고른다. 멈춤점은 놓을 때 한 번만 확정한다. */
	import { onDestroy, tick } from 'svelte';
	import { Pause, Play } from '@lucide/svelte';
	import { Slider } from 'bits-ui';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import BeatHandle from './BeatHandle.svelte';
	import type { EditorPart, EditorView } from './editor.client.ts';
	import type { TransitionJson } from './format.wire.ts';
	import TimelineSettings from './TimelineSettings.svelte';
	import {
		beatChange, beatRefusal, beatRows, diagnostics, entrances, insertBeat, movedBeat, percent, replaceBeat,
		sameLayout, sameSelection, splitAt, switchEntrance, timelinePosition, timingWritable
	} from './timeline-controls.client.ts';

	let { view, actions, stacked = false, blocked = false, scrubbing = $bindable(false) }: EditorPart & { stacked?: boolean; blocked?: boolean; scrubbing?: boolean } = $props();

	/** index가 없는 조작은 아래 진행도 막대, 포인터가 없는 조작은 키보드로 집은 손잡이다. */
	type Grab = {
		start: EditorView;
		node: HTMLElement;
		index: number | null;
		pointer: number | null;
		/** 좌표 환산은 확대를 반영한 화면 폭으로, 크기가 바뀌었는지는 확대와 무관한 배치 폭으로 본다. */
		width: number;
		size: number;
		left: number;
		x: number;
	};
	const uid = $props.id();
	let grab = $state.raw<Grab | null>(null);
	let draft = $state<number | null>(null);
	let axis = $state<HTMLDivElement>();
	let track = $state<HTMLDivElement>();
	let width = $state(0);
	let recent = $state.raw<{ revision: number; index: number } | null>(null);
	let section = $state<HTMLElement>();
	/** 이 구간에서 kind로 오기까지 종류를 바꾸며 떠난 전환. 종류를 돌아가며 보아도 시간과 이징, 종류의 매개변수를 잃지 않는다. */
	let tried: { segment: string; kind: string; enters: TransitionJson[] } = { segment: '', kind: '', enters: [] };
	const segment = $derived(view.segment);
	const target = $derived(view.target);
	const transition = $derived(!!target && 't' in target);
	/** 칸을 쌓은 좁은 화면에서 멈춤점이 없으면 접는다. 나란한 화면에서는 슬라이드가 커지지 않고 구간마다 위아래로 움직이기만 해 접지 않는다. */
	const folded = $derived(stacked && !transition && !segment?.beats.length);
	const range = $derived(transition ? [0, 1] : segment?.range ?? [0, 1]);
	const [from, to] = $derived(range);
	const steps = $derived(Math.max(1, Math.round((to - from) * 1000)));
	const position = $derived(segment && target ? timelinePosition(segment, target) : 0);
	let playhead = $state<number | null>(null);
	const playing = $derived(playhead !== null);
	const value = $derived(playhead ?? (grab?.index === null && draft !== null ? draft : position));
	const sliderValue = $derived(to === from ? 0 : Math.round((value - from) / (to - from) * steps));
	const available = $derived(timingWritable(view));
	const scene = $derived(view.generation.sceneMetas.scenes.find(({ id }) => id === segment?.scene));
	const beats = $derived(segment && grab?.index != null && draft !== null ?
		replaceBeat(segment, grab.index, draft) : segment?.beats ?? []);
	const { marks, rows } = $derived(beatRows(transition ? [] : beats, width, from, to));
	const selected = $derived(recent?.revision === view.revision ? recent.index : beats.findIndex((beat) => beat.at === position));
	/** 지금 자리에 멈춤점을 넣을 수 없는 이유 */
	const refusal = $derived(view.writable ? beatRefusal(view) : null);
	const canAdd = $derived(available && !refusal);
	const canSplit = $derived(available && scene?.continuable && segment?.beats.some((beat) => beat.at === position));
	const warnings = $derived(diagnostics(view));
	const kind = $derived(segment?.enter?.kind ?? 'cut');
	/** 이 허브가 모르는 종류로 들어오면 적힌 이름 그대로 한 칸을 더한다. */
	const kinds = $derived(entrances.has(kind) ? Array.from(entrances) : [...entrances, [kind, kind] as const]);
	/** 시간축은 아래에 붙어 있어 글이 늘면 위로 자란다. 종류를 이어 누르는 동안 단추가 밀리지 않게 전환의 진단은 맨 위에 둔다. */
	const note = $derived(transition ? 'mt-1 @min-[34rem]:order-first @min-[34rem]:mt-0 @min-[34rem]:mb-1' : 'mt-1');

	/** 초점 이동을 기다릴 때 구간이나 자리가 바뀌면 새 선택을 가로채지 않는다. */
	function focusBeat(index: number) {
		const saved = actions.current();
		recent = { revision: saved.revision, index };
		void tick().then(() => {
			if (!sameSelection(saved, actions.current())) return;
			const handle = track?.querySelector<HTMLElement>('[data-beat="' + (index + 1) + '"]');
			(handle ?? axis?.querySelector<HTMLElement>('[role="slider"]'))?.focus({ preventScroll: true });
		});
	}

	/** 단추와 팔레트, B 단축키가 같은 덱과 같은 확정 진행도를 사용한다. 단추가 꺼진 자리에서 키로 불렀으면 단추 옆의 이유를 알린다. */
	export function addBeat(): void {
		if (!segment || grab || !sameSelection(view, actions.current())) return;
		if (refusal) showResult('멈춤 지점을 추가하지 못했습니다. ' + refusal, { id: 'add-beat' });
		if (!canAdd) return;
		const added = insertBeat(segment, position);
		if (!added) return;
		const { op, target } = beatChange(segment, added.beats, position);
		if (actions.commit(op, target)) focusBeat(added.index);
	}

	/** 지우기 키가 구간 삭제로 전파되지 않도록 버튼과 키보드에서 같은 연산을 쓴다. */
	function removeBeat(index: number) {
		if (!available || !segment || grab || !beats[index] || !sameSelection(view, actions.current())) return;
		const next = beats.filter((_, i) => i !== index);
		const { op, target } = beatChange(segment, next, position);
		if (actions.commit(op, target)) focusBeat(Math.min(index, next.length - 1));
	}

	/** 끝점도 멈춤점이면 나눈다. 새 뒤 구간의 목록 항목에 초점을 놓는다. */
	function split() {
		if (!segment || !canSplit || grab || !sameSelection(view, actions.current())) return;
		const change = splitAt(segment, position, () => actions.freshId());
		if (change) actions.commit(change.op, change.target, true);
	}

	/** 도착 화면과 전환을 오간다. 누른 단추가 사라지므로 초점을 바뀐 줄의 단추로 옮긴다. */
	function look(next: { t: number } | { beat: number }) {
		if (!segment || grab) return;
		actions.select({ segment: segment.id, ...next });
		const shown = 't' in next ? '[data-kinds] [aria-checked="true"]' : '[data-look]';
		void tick().then(() => {
			const goal = section?.querySelector<HTMLElement>(shown);
			// 읽기 전용에서는 종류의 단추가 꺼져 있어 초점을 받지 못한다
			(goal?.matches(':disabled') ? axis?.querySelector<HTMLElement>('[role="slider"]') : goal)?.focus({ preventScroll: true });
		});
	}

	/** 고른 종류를 바로 적용한다. 전환의 양 끝에서는 종류가 드러나지 않으므로 가운데로 간다. */
	function pickKind(next: string) {
		if (!next || next === kind || !segment || !available || !target || !('t' in target) || grab || !sameSelection(view, actions.current())) return;
		const { id, enter } = segment;
		const { enters } = tried;
		const t = target.t > 0 && target.t < 1 ? target.t : 0.5;
		if (!actions.commit({ kind: 'setEnter', id, enter: switchEntrance(enter, next, enters) }, { segment: id, t })) return;
		tried = { segment: id, kind: next, enters: enter && enter.kind !== 'cut' ? [...enters.filter((item) => item.kind !== enter.kind), enter] : enters };
	}

	// 되돌렸거나 다른 데서 종류를 바꿨거나 구간을 떠났으면 버린다. 두면 되돌린 시간이 다음에 고른 종류에 다시 적힌다.
	$effect(() => {
		if (segment?.id !== tried.segment || kind !== tried.kind) tried = { segment: '', kind: '', enters: [] };
	});

	/** 막대의 정수 눈금을 절대 진행도 또는 이징 전 전환 시간으로 되돌린다. */
	function point(step: number) {
		if (step <= 0) return from;
		if (step >= steps) return to;
		return Math.max(from, Math.min(to, Number((from + step * (to - from) / steps).toPrecision(14))));
	}

	/** 막대를 훑는 동안과 놓을 때 같은 종류의 자리를 보낸다. */
	function at(segment: string, value: number) {
		return transition ? { segment, t: value } : { segment, progress: value };
	}

	// 막대를 훑을 때와 같은 임시 그림만 보내고, 멈출 때 한 번만 편집기의 위치를 옮긴다.
	let start: EditorView | undefined;
	let frame = 0;
	function pause(keep = true) {
		cancelAnimationFrame(frame);
		const current = playhead;
		playhead = null;
		if (current === null || !start?.segment || !sameSelection(start, actions.current())) return;
		const slide = start.segment;
		if (!keep) return actions.cancel();
		const beat = slide.beats.findIndex((item) => item.at === current);
		actions.select(!transition && (beat >= 0 || current === from)
			? { segment: slide.id, beat: beat + 1 } : at(slide.id, current));
	}

	function play() {
		if (playing) return pause();
		if (!segment || blocked || grab || from === to) return;
		start = view;
		const slide = segment;
		const stops = transition ? [{ at: 1, dur: slide.enter?.dur ?? 500 }] :
			slide.beats.length ? slide.beats : [{ at: to, dur: 1600 }];
		const end = stops[stops.length - 1].at;
		let cursor = position >= end ? from : position;
		let index = stops.findIndex((stop) => stop.at > cursor);
		if (index < 0) return;
		playhead = cursor;
		let since = performance.now();
		function advance(now: number) {
			if (!start || !sameSelection(start, actions.current()) || blocked || view.preview?.error) return pause(false);
			const stop = stops[index];
			const previous = index ? stops[index - 1].at : from;
			const duration = (stop.dur ?? scene?.beatDur ?? 800) * (stop.at - cursor) / (stop.at - previous);
			const fraction = duration ? Math.min(1, Math.max(0, now - since) / duration) : 1;
			const next = fraction === 1 ? stop.at : cursor + (stop.at - cursor) * fraction;
			if (now >= since && !view.preview?.pending) {
				playhead = next;
				if (fraction === 1 && ++index === stops.length) return pause();
				if (!actions.preview(null, at(slide.id, next))) return pause(false);
				if (fraction === 1) {
					cursor = next;
					since = now + (stop.auto ?? 350);
				}
			}
			frame = requestAnimationFrame(advance);
		}
		frame = requestAnimationFrame(advance);
	}

	/** Slider가 키보드로 고른 한 눈금은 그 자리에서 바로 확정한다. */
	function scrub(step: number) {
		if (playing) pause(false);
		if (grab || !segment || !sameSelection(view, actions.current())) return;
		const next = at(segment.id, point(step));
		if (actions.preview(null, next)) actions.select(next);
	}

	/** 같은 포인터의 움직임만 받기 위해 문서 전체를 듣는 Slider보다 먼저 캡처한다. */
	function begin(event: PointerEvent, index: number | null) {
		if (playing) pause(false);
		event.stopPropagation();
		if ((index === null && from === to) || event.button !== 0 || !event.isPrimary || !axis || grab || !sameSelection(view, actions.current())) return;
		const node = event.currentTarget;
		if (!(node instanceof HTMLElement)) return;
		const rect = axis.getBoundingClientRect();
		if (!rect.width) return;
		event.preventDefault();
		const focus = index === null ? axis.querySelector<HTMLElement>('[role="slider"]') : node;
		focus?.focus({ preventScroll: true });
		node.setPointerCapture(event.pointerId);
		grab = { start: view, node, index, pointer: event.pointerId, width: rect.width, size: axis.clientWidth, left: rect.left, x: event.clientX };
		if (index === null) drag(event);
	}

	/** 움직이는 동안 이력을 만들지 않으며 실제로 그릴 수 있는 값만 보여 준다. */
	function preview(next: number) {
		if (!grab || !segment || next === draft) return;
		if (!sameLayout(grab.start, actions.current())) return cancel();
		if (grab.index === null) {
			if (actions.preview(null, at(segment.id, next))) draft = next;
		} else if (available) {
			const { op, target } = beatChange(segment, replaceBeat(segment, grab.index, next), position);
			if (actions.preview(op, target)) draft = next;
		}
	}

	/** 손잡이를 누른 위치와 중심의 차이를 유지해 클릭과 끌기를 구별한다. */
	function drag(event: PointerEvent) {
		if (!grab || event.pointerId !== grab.pointer || !segment) return;
		if (!sameLayout(grab.start, actions.current())) return cancel();
		const { index, left, width, x } = grab;
		if (index === null) return preview(point(Math.round((event.clientX - left) / width * steps)));
		if (!available || (draft === null && Math.abs(event.clientX - x) < 3)) return;
		const start = segment.beats[index].at;
		preview(movedBeat(segment, index, start + (event.clientX - x) / width * (to - from)));
	}

	/** 먼저 조작을 닫아 캡처 해제나 뒤늦은 pointerup이 같은 편집을 재실행하지 않게 한다. */
	function release(active: Grab) {
		grab = null;
		draft = null;
		if (active.pointer !== null && active.node.hasPointerCapture(active.pointer)) active.node.releasePointerCapture(active.pointer);
	}

	/** 취소 시 바뀐 선택의 새 미리보기는 건드리지 않는다. */
	function cancel() {
		if (playing) pause(false);
		if (!grab) return;
		const active = grab;
		release(active);
		if (sameSelection(active.start, actions.current())) actions.cancel();
	}

	/** 원래 값으로 되돌아온 끌기는 이력 없이 끝내고, 움직이지 않은 누르기는 자리만 고른다. */
	function finish() {
		if (!grab || !segment || !sameLayout(grab.start, actions.current())) return cancel();
		const { index } = grab;
		const next = draft;
		release(grab);
		if (index === null) {
			if (next === null) actions.cancel();
			else actions.select(at(segment.id, next));
		} else if (next === null) {
			actions.select({ segment: segment.id, beat: index + 1 });
		} else if (next === segment.beats[index].at) actions.cancel();
		else move(index, next);
	}

	/** 단발 키 입력과 끌기 완료가 같은 연산 하나를 만든다. */
	function move(index: number, next: number) {
		if (!segment || !available || segment.beats[index].at === next) return;
		const { op, target } = beatChange(segment, replaceBeat(segment, index, next), position);
		if (actions.commit(op, target)) focusBeat(index);
		else actions.cancel();
	}

	/** 포인터를 놓은 마지막 좌표도 반영한다. */
	function end(event: PointerEvent) {
		if (grab?.pointer !== event.pointerId) return;
		drag(event);
		finish();
	}

	/** 다른 손가락의 취소는 현재 조작에 영향을 주지 않는다. */
	function lost(event: PointerEvent) {
		if (grab?.pointer === event.pointerId) cancel();
	}

	/** 입력기나 대화창이 쓴 키는 받지 않는다. */
	function escape(event: KeyboardEvent) {
		if ((!grab && !playing) || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
		event.preventDefault();
		event.stopPropagation();
		cancel();
	}

	/** 키보드로 집었으면 놓기 전까지 미리보기만 갱신한다. 방향키만 쓰면 한 번에 1%p다. */
	function key(event: KeyboardEvent, index: number) {
		const node = event.currentTarget;
		if (!(node instanceof HTMLElement) || !segment || event.defaultPrevented) return;
		if (event.isComposing || event.keyCode === 229) return event.stopPropagation();
		if (!sameSelection(view, actions.current())) return;
		if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat) removeBeat(index);
			return;
		}
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (event.key === 'Escape') return escape(event);
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			if (event.repeat) return;
			if (grab?.pointer === null && grab.index === index) finish();
			else if (!grab && available) grab = { start: view, node, index, pointer: null, width, size: width, left: 0, x: 0 };
			else if (!grab) actions.select({ segment: segment.id, beat: index + 1 });
		} else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
			event.preventDefault();
			if (!available || (grab && (grab.pointer !== null || grab.index !== index))) return;
			const delta = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -0.01 : 0.01;
			const next = movedBeat(segment, index, beats[index].at + delta);
			if (grab) preview(next);
			else move(index, next);
		}
	}

	$effect(() => {
		if (grab && (!sameLayout(grab.start, view) || width !== grab.size)) cancel();
	});
	$effect(() => { scrubbing = grab !== null || playing; });
	onDestroy(() => { cancel(); scrubbing = false; });
</script>

<svelte:window onpointermove={drag} onpointerup={end} onpointercancel={lost} onkeydown={escape} onblur={cancel} />

{#if segment && target}
	<section bind:this={section} class={['@container flex min-w-0 shrink-0 border-t bg-background text-xs', folded ? 'folded' : 'flex-col p-3']}
		aria-label="타임라인" data-scrub data-value={value} data-folded={folded || undefined}>
		<div class="head flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
			<Button size="sm" variant="secondary" disabled={!!grab || from === to} onclick={play} data-slide-play
				title={playing ? '여기서 일시정지 (Esc로 취소)' : transition ? '슬라이드 전환 재생' : '현재 슬라이드만 재생합니다'}>
				{#if playing}<Pause aria-hidden="true" />일시정지{:else}<Play aria-hidden="true" />{transition ? '전환 재생' : folded ? '재생' : '이 슬라이드 재생'}{/if}
			</Button>
			{#if !folded}
				<h2 class="mr-auto font-semibold">{transition ? '슬라이드 전환' : '멈춤 지점'}</h2>
			{/if}
			{#if transition}
				<ToggleGroup.Root type="single" variant="outline" spacing={1} class="mr-auto flex-wrap @max-[34rem]:order-last @max-[34rem]:w-full"
					aria-label="전환 종류" data-kinds disabled={!available || !!grab} bind:value={() => kind, pickKind}>
					{#each kinds as [choice, name] (choice)}
						<ToggleGroup.Item value={choice} class="data-[state=on]:border-selected data-[state=on]:bg-transparent data-[state=on]:text-selected [@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11">{name}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
			{/if}
			<span class="now text-muted-foreground tabular-nums">{percent(value)}{transition || folded ? '' : ' · ' + beats.length + '개'}</span>
		</div>
		{#if !transition && !folded}
			<p class="mt-1 text-2xs text-muted-foreground">발표 중 한 번 넘길 때마다 다음 지점까지 움직입니다.{beats.length ? '' : ' 지금은 첫 화면만 보입니다.'}</p>
		{/if}
		<div class="track px-6" bind:this={track} data-timeline>
			{#if !transition && !folded}
				<div class="relative mt-1" style:height={rows * 46 + 'px'} role="group" aria-label="멈춤 지점 손잡이" data-handle-lane>
					{#each marks as mark (mark.index)}
						<BeatHandle {mark} dragging={grab?.index === mark.index} chosen={selected === mark.index}
							onkeydown={(event) => key(event, mark.index)} onpointerdown={(event) => begin(event, mark.index)}
							onlostpointercapture={lost} onblur={() => { if (grab?.index === mark.index) cancel(); }}
							onclick={(event) => {
								if (!event.detail && segment && !grab && sameSelection(view, actions.current())) actions.select({ segment: segment.id, beat: mark.index + 1 });
							}} />
					{/each}
				</div>
			{/if}

			<div bind:this={axis} bind:clientWidth={width} class="axis" data-axis
				onpointerdowncapture={(event) => begin(event, null)} onlostpointercapture={lost}
				onkeydowncapture={(event) => {
					if (event.key === 'Escape') escape(event);
					else if (grab || event.isComposing || event.keyCode === 229) event.stopPropagation();
				}}>
				<Slider.Root type="single" disabled={to === from} min={0} max={steps} step={1} value={sliderValue} thumbPositioning="exact"
					onValueChange={scrub} class="slider relative flex items-center">
					<span class="rail" aria-hidden="true"></span>
					<Slider.Range class="fill" />
					{#each marks as mark (mark.index)}
						<span class="tick" style:left={mark.position + '%'} aria-hidden="true"></span>
					{/each}
					<Slider.Thumb index={0} aria-label={transition ? '전환 진행도' : '진행도'} aria-valuetext={percent(value)}
						class="thumb size-7 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
				</Slider.Root>
			</div>
			<div class="ends flex justify-between gap-1 text-2xs text-muted-foreground tabular-nums">
				<span aria-hidden="true">{percent(from)}</span>
				<!-- 단추 옆에 자리가 없는 폭과 접은 줄에서는 이유를 막대 밑에 적어 단추 줄이 늘지 않게 한다 -->
				{#if refusal && !transition}<span id={uid} class={['truncate', !folded && '@min-[34rem]:hidden']} data-beat-refusal>{refusal}</span>{/if}
				<span aria-hidden="true">{percent(to)}</span>
			</div>
		</div>
		<div class="actions mt-2 flex flex-wrap items-center gap-1" data-beat-actions>
			{#if transition}
				<Button variant="outline" size="sm" disabled={!!grab} onclick={() => look({ beat: 0 })}>첫 화면</Button>
				{#if kind !== 'cut'}
					<TimelineSettings {view} {actions} mode="transition" disabled={!!grab || !available} />
				{/if}
			{:else}
				<!-- 이유는 두 줄까지 단추의 높이 안에서 꺾이고, 나머지 단추는 오른쪽 끝에 서서 이유가 사라져도 움직이지 않는다 -->
				<div class="add flex min-w-0 items-center gap-2 @min-[34rem]:flex-1 @min-[34rem]:basis-40">
					<Button variant="outline" size="sm" data-add-beat disabled={!canAdd || !!grab || playing} aria-describedby={refusal ? uid : undefined} onclick={addBeat}>멈춤 지점 추가</Button>
					{#if refusal && !folded}<span class="-my-1 min-w-0 text-2xs leading-tight text-muted-foreground @max-[34rem]:hidden" aria-hidden="true">{refusal}</span>{/if}
				</div>
				{#if !folded}
					<TimelineSettings {view} {actions} mode="beat" index={selected} disabled={playing || !!grab || !available || !beats[selected]} />
					<Button variant="ghost" size="sm" disabled={playing || !!grab || !available || !beats[selected]} onclick={() => removeBeat(selected)}>멈춤 지점 삭제</Button>
					{#if scene?.continuable}
						<Button variant="ghost" size="sm" disabled={!!grab || !canSplit} onclick={split}>여기서 나누기</Button>
					{/if}
				{/if}
				<TimelineSettings {view} {actions} mode="segment" compact={folded} disabled={!!grab || !view.writable} />
				{#if view.deck.segments[0]?.id !== segment.id}
					<Button variant="ghost" size="sm" data-look disabled={!!grab} onclick={() => look({ t: 0.5 })}>전환: {entrances.get(kind) ?? kind}</Button>
				{/if}
			{/if}
		</div>
		{#if grab?.index != null && beats[grab.index]}
			<span class="sr-only" role="status">{percent(beats[grab.index].at)} 멈춤 지점 이동 중</span>
		{/if}
		{#if !scene || scene.version < segment.sceneVersion}
			<p class="mt-1 break-all text-warning">{!scene ? '없는 장면' : '더 새로운 버전이 필요한 장면'} · {segment.scene}</p>
		{/if}
		{#if transition && view.preview?.result?.transition?.actual === 'morph'}
			<p class={['break-all text-muted-foreground', note]}>모핑으로 이어지는 요소 · {view.preview.result.transition.matched.join(', ')}</p>
		{/if}
		{#each warnings as warning (warning)}
			<p class={['break-words text-warning', note]} data-transition-warning>{warning}</p>
		{/each}
	</section>
{/if}

<style>
	@media (hover: none) { [data-beat-actions] :global(button) { min-height: 2.75rem; } }
	.axis { position: relative; touch-action: none; }
	.axis :global(.slider) { height: var(--slider, 2rem); }
	.rail, .axis :global(.fill) { position: absolute; height: 0.25rem; border-radius: var(--radius); }
	.rail { width: 100%; background: var(--muted); border: 1px solid var(--input); }
	.axis :global(.fill) { background: var(--selected); }
	.tick { width: 2px; height: 0.75rem; position: absolute; transform: translateX(-50%); background: var(--muted-foreground); pointer-events: none; }
	.axis :global(.thumb) { z-index: 1; display: grid; place-items: center; }
	.axis :global(.thumb)::after { content: ''; width: 0.875rem; height: 0.875rem; border: 2px solid var(--background); border-radius: 50%; background: var(--selected); }

	/* 접은 한 줄: 제목, 막대, 지금 %, 넣기, 설정, 전환 차례로 늘어놓는다. 양 끝의 %와 이유는 막대의 칸 안에 두어 높이가 바뀌지 않는다. */
	.folded { --bar: 2.625rem; flex-wrap: wrap; align-items: center; column-gap: 0.5rem; padding: 0.125rem 0.75rem 0.375rem; }
	.folded > p { order: 5; flex-basis: 100%; }
	.folded .head, .folded .actions { display: contents; }
	.folded .track { order: 1; flex: 1 1 8rem; min-width: 0; padding-inline: 0.875rem; }
	.folded .axis { height: var(--bar); --slider: calc(var(--bar) - 0.875rem); }
	.folded .ends { height: 0.875rem; margin: -0.875rem -0.875rem 0; pointer-events: none; }
	.folded .now { order: 2; flex: none; width: 4rem; text-align: right; } /* 끄는 동안 폭이 바뀌면 막대도 바뀌어 끌기가 취소된다. */
	.folded .add { order: 3; flex: none; }
	.folded .actions > :global(button) { order: 4; }
	@media (hover: none) { .folded { --bar: 2.75rem; } }
	@container (width < 32rem) { /* 좁으면 막대와 넣기를 둘째 줄로 내린다. 빈 상자가 줄을 가른다. */
		.folded::before { content: ''; order: 3; flex-basis: 100%; }
		.folded .now { order: 0; width: auto; margin-right: auto; text-align: left; }
		.folded .actions > :global(button) { order: 2; }
		.folded .track, .folded .add { order: 4; margin-bottom: 0.125rem; }
	}
</style>
