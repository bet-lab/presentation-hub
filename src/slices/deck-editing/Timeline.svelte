<script lang="ts">
	/** 진행도와 전환은 자리만 고른다. 멈춤점은 놓을 때 한 번만 확정한다. */
	import { onDestroy, tick } from 'svelte';
	import { Blend, CircleDashed, MoveRight, PlayCircle, Scissors, Shapes, ZoomIn } from '@lucide/svelte';
	import { Slider } from 'bits-ui';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import BeatHandle from './BeatHandle.svelte';
	import { noEntrance } from './editor-position.client.ts';
	import type { EditorPart, EditorView } from './editor.client.ts';
	import type { TransitionJson } from './format.wire.ts';
	import { NOTHING_TO_PLAY, playRequest } from './playback.client.ts';
	import type { PreviewTargetJson } from './preview.client.ts';
	import TimingControls from './TimingControls.svelte';
	import TimelineSettings from './TimelineSettings.svelte';
	import {
		beatChange, beatRefusal, beatRows, diagnostics, entrances, insertBeat, movedBeat, percent, replaceBeat,
		sameLayout, sameSelection, splitAt, switchEntrance, timelinePosition, timingWritable
	} from './timeline-controls.client.ts';

	let { view, actions, playing, play, pause, stacked = false, scrubbing = $bindable(false) }: EditorPart & {
		/** 재생하는 동안 무대가 지나는 자리 */
		playing: PreviewTargetJson | null;
		/** 재생을 시작하거나 멈춘다 */
		play(): void;
		pause(): void;
		stacked?: boolean; scrubbing?: boolean;
	} = $props();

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
	let controls = $state<ReturnType<typeof TimingControls>>();
	/** 이 구간에서 kind로 오기까지 종류를 바꾸며 떠난 전환. 종류를 돌아가며 보아도 시간과 이징, 종류의 매개변수를 잃지 않는다. */
	let tried: { segment: string; kind: string; enters: TransitionJson[] } = { segment: '', kind: '', enters: [] };
	const segment = $derived(view.segment);
	const target = $derived(view.target);
	const unavailable = $derived(segment && noEntrance(view.deck, segment));
	const transition = $derived(!!target && 't' in target);
	/** 칸을 쌓은 좁은 화면에서 멈춤점이 없으면 접는다. 나란한 화면에서는 슬라이드가 커지지 않고 구간마다 위아래로 움직이기만 해 접지 않는다. */
	const folded = $derived(stacked && !transition && !segment?.beats.length);
	const range = $derived(transition ? [0, 1] : segment?.range ?? [0, 1]);
	const [from, to] = $derived(range);
	const steps = $derived(Math.max(1, Math.round((to - from) * 1000)));
	const position = $derived(segment && target ? timelinePosition(segment, target) : 0);
	/** 전환을 지나는 동안에도 멈춤 지점의 막대는 도착에 서 있다 */
	const entering = $derived(!!playing && 't' in playing);
	const passing = $derived(!playing || !segment ? null : entering === transition ? timelinePosition(segment, playing) : transition ? 1 : from);
	const value = $derived(passing ?? (grab?.index === null && draft !== null ? draft : position));
	const sliderValue = $derived(to === from ? 0 : Math.round((value - from) / (to - from) * steps));
	const available = $derived(timingWritable(view));
	const scene = $derived(view.generation.sceneMetas.scenes.find(({ id }) => id === segment?.scene));
	const beats = $derived(segment && grab?.index != null && draft !== null ?
		replaceBeat(segment, grab.index, draft) : segment?.beats ?? []);
	const { marks, rows } = $derived(beatRows(transition ? [] : beats, width, from, to));
	const selected = $derived(playing ? ('beat' in playing ? playing.beat - 1 : -1) :
		recent?.revision === view.revision ? recent.index : beats.findIndex((beat) => beat.at === position));
	const playable = $derived(!!target && !view.preview?.error && playRequest(view.deck, target) !== null);
	/** 지금 자리에 멈춤점을 넣을 수 없는 이유. 재생하는 동안에는 자리가 계속 바뀌어 적지 않는다 */
	const refusal = $derived(view.writable && !playing ? beatRefusal(view) : null);
	/** 안내를 걷고 진행도를 옮기는 동안에도 접은 시간축에서 도착점 안내의 줄 수를 지킨다. */
	const arrivalHint = $derived(folded && view.writable && segment
		? beatRefusal({ ...view, target: { segment: segment.id, beat: 0 } }) : null);
	const canAdd = $derived(available && !refusal);
	const canSplit = $derived(!playing && available && scene?.continuable && segment?.beats.some((beat) => beat.at === position));
	const warnings = $derived(diagnostics(view));
	const kind = $derived(segment?.enter?.kind ?? 'cut');
	const icons = new Map([['cut', Scissors], ['fade', CircleDashed], ['crossfade', Blend], ['push', MoveRight],
		['zoom', ZoomIn], ['morph', Shapes], ['continue', PlayCircle]]);
	const Entrance = $derived(icons.get(kind) ?? MoveRight);
	const timingIndex = $derived(selected >= 0 ? selected : beats.findIndex((beat) => beat.at > value));
	const active = $derived(transition ? undefined : beats[timingIndex]);
	const destination = $derived(timingIndex + 1 < beats.length ? '다음 장면' : view.deck.segments.at(-1)?.id !== segment?.id ? '다음 슬라이드' : null);
	const motion = $derived(transition ? segment?.enter : active);
	const duration = $derived(motion?.dur ?? (transition ? 500 : scene?.beatDur));
	const easing = $derived(motion?.ease ?? 'ease-in-out');
	const curves = new Map([
		['linear', ['M0 100 L100 0', '일정한 속도']], ['ease-in', ['M0 100 C42 100 100 0 100 0', '가속']],
		['ease-out', ['M0 100 C0 100 58 0 100 0', '감속']], ['ease', ['M0 100 C25 90 25 0 100 0', '부드럽게']],
		['ease-in-out', ['M0 100 C42 100 58 0 100 0', '가속 후 감속']]
	]);
	// 진행도 축 위에서 각 지점으로 들어가는 구간에 해당하는 CSS 이징을 그린다.
	const spans = $derived.by(() => {
		if (transition) return [{ start: 0, end: 100, ease: easing, instant: kind === 'cut' || duration === 0, preview: false }];
		const parts = marks.map(({ index, position }) => ({
			start: marks[index - 1]?.position ?? 0, end: position,
			ease: beats[index].ease ?? 'ease-in-out', instant: beats[index].dur === 0, preview: false
		}));
		const last = parts.at(-1);
		if (last && last.end < 100) parts.push({ start: last.end, end: 100, ease: 'ease-in-out', instant: false, preview: true });
		return parts;
	});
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
		// 재생하다 누르면 그때 보이던 자리에 넣는다
		if (playing) pause();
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
		if (playing) pause();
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

	/** 도착 화면과 전환을 오간다. 「첫 화면」 단추는 누르면 사라지므로 초점을 전환 단추가 받는다. */
	function look(next: { t: number } | { beat: number }) {
		if (!segment || grab) return;
		actions.select({ segment: segment.id, ...next });
		void tick().then(() => section?.querySelector<HTMLElement>('[data-look]')?.focus({ preventScroll: true }));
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

	/** Slider가 키보드로 고른 한 눈금은 그 자리에서 바로 확정한다. */
	function scrub(step: number) {
		if (grab || !segment || !sameSelection(view, actions.current())) return;
		const next = at(segment.id, point(step));
		if (actions.preview(null, next)) actions.select(next);
	}

	/** 같은 포인터의 움직임만 받기 위해 문서 전체를 듣는 Slider보다 먼저 캡처한다. */
	function begin(event: PointerEvent, index: number | null) {
		event.stopPropagation();
		if ((index === null && from === to) || event.button !== 0 || !event.isPrimary || !axis || grab || !sameSelection(view, actions.current())) return;
		const node = event.currentTarget;
		if (!(node instanceof HTMLElement)) return;
		const rect = axis.getBoundingClientRect();
		if (!rect.width) return;
		event.preventDefault();
		if (playing) pause();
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
		if (!grab) return;
		const active = grab;
		release(active);
		if (sameSelection(active.start, actions.current())) actions.cancel();
	}

	/** 처음 누르면 선택하고, 다시 누르면 이동 시간을 바로 입력한다. */
	function activate(index: number) {
		if (!segment || grab || !sameSelection(view, actions.current())) return;
		if (available && !playing && selected === index && controls) controls.focusTime();
		else actions.select({ segment: segment.id, beat: index + 1 });
	}

	/** 원래 값으로 되돌아온 끌기는 시간 칸에 초점을 옮기거나 이력을 만들지 않는다. */
	function finish() {
		if (!grab || !segment || !sameLayout(grab.start, actions.current())) return cancel();
		const { index } = grab;
		const next = draft;
		release(grab);
		if (index === null) {
			if (next === null) actions.cancel();
			else actions.select(at(segment.id, next));
		} else if (next === null) {
			activate(index);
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
		if (!grab || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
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
		const moves = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key);
		// 손잡이가 받는 키만 재생을 멈춘다. P까지 여기서 멈추면 창이 받아 다시 재생한다
		if (playing && (moves || event.key === 'Enter' || event.key === ' ')) pause();
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			if (event.repeat) return;
			if (grab?.pointer === null && grab.index === index) finish();
			else if (!grab && event.key === 'Enter') activate(index);
			else if (!grab && available) grab = { start: view, node, index, pointer: null, width, size: width, left: 0, x: 0 };
			else if (!grab) actions.select({ segment: segment.id, beat: index + 1 });
		} else if (moves) {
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
	$effect(() => { scrubbing = grab !== null; });
	onDestroy(() => { cancel(); scrubbing = false; });
</script>

<svelte:window onpointermove={drag} onpointerup={end} onpointercancel={lost} onkeydown={escape} onblur={cancel} />

{#if segment && target}
	<section bind:this={section} class={['@container flex min-w-0 shrink-0 flex-col border-t bg-background text-xs', folded && 'folded']}
		aria-label="타임라인" data-scrub data-value={value} data-folded={folded || undefined} data-playing={playing ? '' : undefined}>
		<div class="line">
			<h2 class="title font-semibold">{transition ? '슬라이드 전환' : folded ? '진행도' : '멈춤 지점'}
				{#if !transition && !folded}<span class="ml-1 font-normal text-muted-foreground tabular-nums">{beats.length}개</span>{/if}
			</h2>
			<!-- 재생하는 동안 소수가 붙었다 떨어지며 글이 떨리지 않게 한다 -->
			<span class="now text-muted-foreground tabular-nums">{from > 0 || to < 1 ? percent(from) + '–' + percent(to) + ' 가운데 ' : ''}{percent(playing ? Math.round(value * 100) / 100 : value)}</span>
			<span class="play">
				<Button variant="secondary" size="icon-lg" class="w-auto gap-1 px-2 [@media(hover:none)]:min-h-11" data-play disabled={!playable || !!grab}
					aria-label={playing ? '멈추기' : '재생'} title={playable || playing ? (playing ? '멈추기 (P)' : '이 슬라이드 재생 (P)') : view.preview?.error ?? NOTHING_TO_PLAY} onclick={play}>
					{#if playing}<Pause fill="currentColor" aria-hidden="true" />{:else}<Play fill="currentColor" aria-hidden="true" />{/if}
					<span class="hidden @min-[32rem]:inline">{playing ? '멈추기' : '재생'}</span>
				</Button>
			</span>
			<div class="enter">
				{#if !unavailable}
					<span class="label text-2xs text-muted-foreground" aria-hidden="true">들어오는 전환</span>
					<Button variant="outline" class={['w-full [@media(hover:none)]:min-h-11', (transition || entering) && 'border-selected text-selected']} data-look disabled={!!grab}
						aria-label={'전환: ' + (entrances.get(kind) ?? kind)} aria-pressed={transition} title={transition ? '첫 장면으로 돌아가기' : '이 슬라이드로 들어오는 전환 보기'}
						onclick={() => look(transition ? { beat: 0 } : { t: 0.5 })}>
						<Entrance aria-hidden="true" /><span class="truncate">{entrances.get(kind) ?? kind}</span>
					</Button>
				{:else}
					<span class="grid h-7 place-items-center text-2xs text-muted-foreground">{unavailable}</span>
				{/if}
			</div>
			{#if transition}
				<ToggleGroup.Root type="single" variant="outline" spacing={1} class="lane kinds flex-wrap" aria-label="전환 종류" data-kinds
					disabled={!available || !!grab} bind:value={() => kind, pickKind}>
					{#each kinds as [choice, name] (choice)}
						<ToggleGroup.Item value={choice} class="data-[state=on]:border-selected data-[state=on]:bg-transparent data-[state=on]:text-selected [@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11">{name}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
			{:else if !folded}
				<div class="lane handles" style:height={rows * 46 + 'px'} bind:this={track} role="group" aria-label="멈춤 지점 손잡이" data-handle-lane>
					{#each marks as mark (mark.index)}
						<BeatHandle {mark} auto={beats[mark.index]?.auto} editable={available && !playing} dragging={grab?.index === mark.index} chosen={selected === mark.index}
							onkeydown={(event) => key(event, mark.index)} onpointerdown={(event) => begin(event, mark.index)}
							onlostpointercapture={lost} onblur={() => { if (grab?.index === mark.index) cancel(); }}
							onclick={(event) => {
								if (!event.detail) activate(mark.index);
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
					{#each spans as span, i (i)}
						<svg class={['curve', (transition || (span.preview ? timingIndex < 0 : i === timingIndex)) && 'highlight']} aria-hidden="true" data-ease={span.ease} data-preview-end={span.preview || undefined}
							viewBox="0 -12 100 124" preserveAspectRatio="none" style:left={span.start + '%'} style:width={span.end - span.start + '%'}>
							<path d={span.instant ? 'M0 100 V0 H100' : curves.get(span.ease)?.[0] ?? 'M0 100 C42 100 58 0 100 0'}
								fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray={span.preview ? '3 4' : undefined} stroke-linecap="round" vector-effect="non-scaling-stroke" />
						</svg>
					{/each}
					<span class="rail" aria-hidden="true"></span>
					<Slider.Range class="fill" />
					{#each marks as mark (mark.index)}
						<span class="tick" style:left={mark.position + '%'} aria-hidden="true"></span>
					{/each}
					<Slider.Thumb index={0} aria-label={transition ? '전환 진행도' : '진행도'} aria-valuetext={percent(value)}
						class="thumb size-7 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
				</Slider.Root>
			</div>
			{#if !folded && (beats.length || transition)}
				<div class="timing" data-timing>
					{#if transition && kind === 'cut'}
						<span class="text-muted-foreground">즉시 전환</span>
					{:else if active || transition}
						<TimingControls bind:this={controls} {view} {actions} {curves} {transition} index={timingIndex}
							{destination} defaultMs={transition ? 500 : scene?.beatDur} disabled={!available || !!grab || !!playing} />
					{:else}
						<span class="text-muted-foreground">{value >= to ? '재생 끝 · ' + percent(to) : percent(to) + '까지 미리보기'}</span>
					{/if}
				</div>
			{/if}
			<div class="actions flex flex-wrap items-center gap-1" data-beat-actions>
				{#if transition}
					<Button variant="outline" size="sm" disabled={!!grab} onclick={() => look({ beat: 0 })}>첫 장면</Button>
				{:else}
					<Button variant="outline" size="sm" data-add-beat disabled={!canAdd || !!grab} aria-describedby={refusal ? uid : undefined} onclick={addBeat}>멈춤 지점 추가</Button>
					<!-- 고른 멈춤 지점의 단추와 넣을 수 없는 이유는 한자리를 나눠 쓴다. 오른쪽 끝의 단추는 어느 쪽이 보여도 움직이지 않는다 -->
					{#if !folded && !playing && beats[selected]}
						<Button variant="ghost" size="sm" disabled={!!grab || !available} onclick={() => removeBeat(selected)}>멈춤 지점 삭제</Button>
						{#if scene?.continuable}
							<Button variant="ghost" size="sm" disabled={!!grab || !canSplit} onclick={split}>여기서 나누기</Button>
						{/if}
					{/if}
					{#if refusal || arrivalHint}
						<span id={uid} class={['why text-2xs text-muted-foreground', !refusal && 'invisible', !folded && beats[selected] && 'sr-only']}
							data-beat-refusal={refusal ? '' : undefined}>{refusal ?? arrivalHint}</span>
					{/if}
					<span class="settings"><TimelineSettings {view} {actions} compact={folded} disabled={!!grab || !view.writable} /></span>
				{/if}
			</div>
		</div>
		{#if grab?.index != null && beats[grab.index]}
			<span class="sr-only" role="status">{percent(beats[grab.index].at)} 멈춤 지점 이동 중</span>
		{/if}
		{#if !scene || scene.version < segment.sceneVersion}
			<p class="mt-1 break-all text-warning">{!scene ? '컴포넌트 없음' : '더 새로운 버전의 컴포넌트 필요'} · {segment.scene}</p>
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
	section { padding: 0.625rem 0.75rem; }
	/* 재생 단추와 전환, 막대가 한 줄에 서고, 그 줄 위에 전환의 이름표와 멈춤 지점이 선다. 전환을 보는 동안에는 멈춤 지점 자리에 종류를 놓아 높이가 같다. */
	.line { display: grid; grid-template-columns: auto 6rem minmax(0, 1fr); column-gap: 0.75rem; align-items: center; }
	.title { grid-area: 1 / 1 / 2 / 3; }
	.now { grid-area: 1 / 3; justify-self: end; }
	.play { grid-area: 3 / 1; display: grid; }
	.enter { grid-area: 2 / 2 / 4 / 3; align-self: end; display: grid; row-gap: 0.25rem; padding-bottom: 0.125rem; }
	.label { text-align: center; }
	.line :global(.lane) { grid-area: 2 / 3; margin-inline: 0.875rem; }
	.handles { position: relative; z-index: 2; margin-bottom: -0.625rem; pointer-events: none; }
	/* 손가락에 맞춘 재생 단추가 줄을 0.75rem 높인다. 가운데 선 막대까지 내려가 손잡이가 눈금에 닿게 한다 */
	@media (hover: none) { .handles { margin-bottom: -1rem; } }
	.line :global(.kinds) { min-height: 2.25rem; padding-bottom: 0.5rem; align-content: center; justify-content: center; margin-inline: 0; }
	.axis { grid-area: 3 / 3; margin-inline: 0.875rem; position: relative; touch-action: none; }
	.timing { grid-area: 4 / 1 / 5 / -1; min-width: 0; min-height: 3.125rem; margin-top: 0.25rem; display: grid; align-items: center; }
	@media (hover: none) { .timing { min-height: 4.125rem; } }
	.actions { grid-area: 5 / 1 / 6 / -1; margin-top: 0.5rem; min-height: 1.5rem; }
	.why { min-width: 0; padding-inline: 0.25rem; }
	.settings { margin-left: auto; }
	.axis :global(.slider) { height: var(--slider, 2rem); }
	.curve { position: absolute; bottom: calc(50% + 3px); height: 18px; overflow: visible; color: var(--muted-foreground); pointer-events: none; opacity: 0.55; }
	.curve.highlight { color: var(--selected); opacity: 1; }
	.rail, .axis :global(.fill) { position: absolute; height: 0.25rem; border-radius: var(--radius); }
	.rail { width: 100%; background: var(--muted); border: 1px solid var(--input); }
	.axis :global(.fill) { background: var(--selected); }
	.tick { width: 2px; height: 0.75rem; position: absolute; transform: translateX(-50%); background: var(--muted-foreground); pointer-events: none; }
	.axis :global(.thumb) { z-index: 1; display: grid; place-items: center; }
	.axis :global(.thumb)::after { content: ''; width: 0.875rem; height: 0.875rem; border: 2px solid var(--background); border-radius: 50%; background: var(--selected); }

	/* 좁으면 전환은 첫 줄로 올라가고 막대가 재생 단추 옆을 다 쓴다. 이유의 자리는 단추 아래에 늘 비워 두어 높이가 바뀌지 않는다. */
	@container (width < 34rem) {
		.line { grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 0.5rem; }
		.title { grid-area: 1 / 1 / 2 / 3; }
		.now { grid-area: 1 / 3; }
		.play { grid-area: 3 / 1; }
		.enter { grid-area: 1 / 2; justify-self: end; align-self: center; padding: 0; }
		.label { display: none; }
		.line :global(.lane) { grid-area: 2 / 2 / 3 / -1; }
		.line :global(.kinds) { grid-area: 2 / 1 / 3 / -1; justify-content: start; margin-block: 0.5rem 0.25rem; }
		.axis { grid-area: 3 / 2 / 4 / -1; }
	}

	/* 접은 줄은 이름·진행률·설정·전환과 재생·막대·추가를 나눈다. 이유는 폭이 충분하면 막대 아래의 여백에 둔다. */
	.folded { padding: 0.125rem 0.75rem 0.375rem; }
	.folded .line {
		--hint-line: calc(var(--text-2xs) * var(--text-2xs--line-height));
		grid-template-columns: auto auto minmax(0, 1fr) auto fit-content(7rem);
		column-gap: 0.5rem;
	}
	.folded .title { grid-area: 1 / 1 / 2 / 3; }
	.folded .now { grid-area: 1 / 3; justify-self: start; }
	.folded .enter { grid-area: 1 / 5; min-width: 0; padding: 0; }
	.folded .label { display: none; }
	.folded .actions { display: contents; }
	.folded .settings { grid-area: 1 / 4; }
	.folded .play { grid-area: 2 / 1; }
	.folded .axis { grid-area: 2 / 2 / 3 / 4; --slider: 2.75rem; }
	.folded .actions > :global([data-add-beat]) { grid-area: 2 / 4 / 3 / 6; }
	/* 첫 줄만 레일 아래의 여백에 걸친다. 줄을 바꾸면 셋째 줄이 아래로 늘어난다. */
	.folded .why { grid-area: 3 / 2 / 4 / 4; margin-block-start: calc(-1 * var(--hint-line)); overflow-wrap: anywhere; pointer-events: none; }

	/* 막대 아래가 좁으면 안내에 한 줄을 남겨, 진행도를 옮겨 글이 사라져도 높이를 유지한다. */
	@container (width < 21rem) {
		.folded .line { grid-template-rows: auto auto minmax(var(--hint-line), auto); }
		.folded .why { grid-area: 3 / 2 / 4 / -1; margin-block-start: 0; }
	}
	/* 들어오는 전환이 있는 장은 추가 단추의 열이 넓다. 안내가 들어갈 줄을 더 일찍 확보한다. */
	@container (21rem <= width < 23rem) {
		.folded:has(.enter :global([data-look])) .line { grid-template-rows: auto auto minmax(var(--hint-line), auto); }
		.folded:has(.enter :global([data-look])) .why { grid-area: 3 / 2 / 4 / -1; margin-block-start: 0; }
	}
</style>
