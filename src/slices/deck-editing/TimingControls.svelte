<script lang="ts">
	import { tick } from 'svelte';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import type { EditorPart, EditorView } from './editor.client.ts';
	import { milliseconds, percent, sameSelection, seconds, transitionValue } from './timeline-controls.client.ts';

	let { view, actions, transition, index, destination, defaultMs, curves, disabled }: EditorPart & {
		transition: boolean;
		index: number;
		destination: string | null;
		defaultMs?: number;
		curves: ReadonlyMap<string, string[]>;
		disabled: boolean;
	} = $props();
	const beat = $derived(transition ? undefined : view.segment?.beats[index]);
	const motion = $derived(transition ? view.segment?.enter : beat);
	const ease = $derived(motion?.ease);
	const automatic = $derived(beat?.auto !== undefined);
	const timeName = $derived(transition ? '전환 시간(초)' : '이동 시간(초)');
	let duration = $state<HTMLInputElement | null>(null);
	let waiting = $state<HTMLInputElement | null>(null);
	let editing: EditorView | null = null;
	const text = (ms?: number) => ms === undefined ? '' : String(seconds(ms));

	// 입력 중인 값은 확정 전까지 덱과 따로 둔다.
	let timeText = $derived(text(motion?.dur));
	let waitText = $derived(text(beat?.auto));

	export async function focusTime() {
		await tick();
		duration?.focus({ preventScroll: true });
		duration?.select();
	}

	/** 바꾼 칸 하나만 반영한다. 손잡이를 고르지 않고 다음 구간의 시간을 바꿔도 보던 위치는 유지한다. */
	function write(...[field, value]: ['auto' | 'dur', number | undefined] | ['ease', string | undefined]) {
		const { segment, target } = view;
		if (disabled || !segment || !target || !sameSelection(view, actions.current())) return;
		if (transition) {
			const before = segment.enter;
			if (!before || before.kind === 'cut' || field === 'auto' || before[field] === value) return;
			const enter = transitionValue(before, before.kind,
				field === 'dur' ? value : before.dur,
				field === 'ease' ? value : before.ease);
			actions.commit({ kind: 'setEnter', id: segment.id, enter }, target);
		} else if (beat && beat[field] !== value) {
			const next = { ...beat };
			if (value === undefined) delete next[field];
			else if (field === 'ease') next.ease = value;
			else next[field] = value;
			actions.commit({ kind: 'setBeats', id: segment.id, beats: segment.beats.with(index, next) }, target);
		}
	}

	function finish(field: 'dur' | 'auto') {
		const before = editing;
		editing = null;
		const raw = (field === 'auto' ? waitText : timeText).trim();
		const saved = text(field === 'auto' ? beat?.auto : motion?.dur);
		if (field === 'auto') waitText = saved;
		else timeText = saved;
		if (!before || !sameSelection(before, view) || raw === saved) return;
		const ms = raw ? milliseconds(Number(raw)) : undefined;
		if (ms !== undefined && (!Number.isFinite(ms) || ms < 0 || ms > Number.MAX_SAFE_INTEGER || !/^([0-9]+\.?[0-9]*|\.[0-9]+)$/.test(raw))) {
			showResult('시간은 0 이상의 숫자로 입력하세요.', { id: 'timing-value' });
			return;
		}
		write(field, ms);
	}

	function keys(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === 'Escape') editing = null;
		event.currentTarget.blur();
	}

	function advance(value: string) {
		if (!value || automatic === (value === 'auto')) return;
		write('auto', value === 'auto' ? 0 : undefined);
		if (value === 'auto') void tick().then(() => { waiting?.focus(); waiting?.select(); });
	}
</script>

<div class="controls flex min-w-0 flex-wrap items-end gap-2 text-xs tabular-nums">
	<label class="grid gap-1">
		<span class="text-2xs text-muted-foreground">{beat ? percent(beat.at) + '까지 이동' : '전환 시간'}</span>
		<span class="relative">
			<Input bind:ref={duration} {disabled} aria-label={timeName} inputmode="decimal" bind:value={timeText}
				placeholder={text(defaultMs)} title="비우면 기본 시간으로 돌아갑니다" class="w-20 pr-6"
				onfocus={() => editing = view} onblur={() => finish('dur')} onkeydown={keys} />
			<span class="unit">초</span>
		</span>
	</label>
	<div class="grid gap-1">
		<span class="text-2xs text-muted-foreground">속도 변화</span>
		<Select.Root type="single" {disabled} value={ease ?? 'default'} onValueChange={(v) => { if (v) write('ease', v === 'default' ? undefined : v); }}>
			<Select.Trigger aria-label="속도 변화" class="w-28"><span class="truncate">{curves.get(ease ?? 'ease-in-out')?.[1] ?? ease}</span></Select.Trigger>
			<Select.Content>
				<Select.Item value="default" label="기본값 · 가속 후 감속" />
				{#if ease && !curves.has(ease) && ease !== 'default'}<Select.Item value={ease} label={ease} />{/if}
				{#each [...curves] as [name, values] (name)}
					<Select.Item value={name} label={values[1]} />
				{/each}
			</Select.Content>
		</Select.Root>
	</div>
	{#if beat}
		<div class="grid gap-1">
			<span class="text-2xs text-muted-foreground">{destination === '다음 슬라이드' ? '발표 시 다음 슬라이드' : destination ?? '발표 끝'}</span>
			<div class="flex items-center gap-1">
				<Select.Root type="single" {disabled} value={automatic ? 'auto' : 'click'} onValueChange={advance}>
					<Select.Trigger aria-label="넘김 방식" class={['w-[4.5rem]', automatic && 'text-selected']}>{automatic ? '자동' : '클릭'}</Select.Trigger>
					<Select.Content>
						<Select.Item value="click" label="클릭" />
						<Select.Item value="auto" label="자동" />
					</Select.Content>
				</Select.Root>
				{#if automatic}
					<span class="relative">
						<Input bind:ref={waiting} {disabled} aria-label="자동 넘김 대기 시간(초)" inputmode="decimal" bind:value={waitText}
							title="0초면 즉시 넘기고 비우면 클릭으로 넘깁니다" class="w-[5.5rem] pr-9"
							onfocus={() => editing = view} onblur={() => finish('auto')} onkeydown={keys} />
						<span class="unit">초 후</span>
					</span>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.unit { position: absolute; top: 50%; right: 0.5rem; transform: translateY(-50%); pointer-events: none; color: var(--muted-foreground); }
	@media (hover: none) { .controls :global(:is(input, button)) { min-height: 2.75rem; } }
</style>
