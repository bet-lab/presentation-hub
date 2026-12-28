<script lang="ts">
	/** 대화창을 연 시점의 구간을 편집한다. 닫기와 Esc는 입력을 버리고 확정값을 유지한다. */
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import { applyEdit, type EditJson } from './edit.client.ts';
	import type { EditorPart, EditorView } from './editor.client.ts';
	import { formatDeck } from './format.wire.ts';
	import type { PreviewTargetJson } from './preview.client.ts';
	import { beatChange, droppedValues, percent, rangeFrom, sameSelection, timelinePosition, timingWritable, toPercent, transitionValue } from './timeline-controls.client.ts';

	let { view, actions, mode, index = -1, compact = false, disabled }: EditorPart & {
		mode: 'beat' | 'segment' | 'transition';
		index?: number;
		/** 여는 단추를 그림으로 줄인다 */
		compact?: boolean;
		disabled: boolean;
	} = $props();
	const title = $derived(({ beat: '멈춤 지점 설정', segment: '슬라이드 설정', transition: '전환 설정' })[mode]);
	const eases = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'];
	let open = $state(false);
	let source = $state.raw<EditorView | null>(null);
	let problems = $state.raw<string[]>([]);
	// 수 칸을 비우면 Svelte가 undefined가 아니라 null을 넣는다.
	let first = $state<number | null | undefined>();
	let last = $state<number | null | undefined>();
	let duration = $state<number | null | undefined>();
	let auto = $state<number | null | undefined>();
	let trigger = $state<HTMLElement | null>(null);
	let handle: HTMLElement | null = null;

	/** 손잡이와 아래 단추에서 같은 설정을 열고, 닫으면 누른 곳으로 돌아간다. */
	export function openFrom(node: HTMLElement) {
		if (disabled || open) return;
		handle = node;
		opened(true);
	}
	let ease = $state('');
	let scene = $state('');
	let composing = $state(false);
	const segment = $derived(source?.segment);
	const beat = $derived(segment?.beats[index]);
	const scenes = $derived(source?.generation.sceneMetas.scenes ?? []);
	const current = $derived(scenes.find(({ id }) => id === segment?.scene));
	// 커밋에 묶은 장면은 이미 쓰는 구간만 그린다. 새로 고르지 않는다
	const choices = $derived(scenes.filter(({ id }) => !id.includes('@')));
	const family = $derived(current?.variantOf ?? current?.id.split('@', 1)[0]);
	/** 범위 칸에 적혀 있던 % */
	const shown = $derived((segment?.range ?? [0, 1]).map(toPercent));
	const members = $derived(source?.deck.segments.filter((item) => item.part && item.part === segment?.part) ?? []);

	/** 매번 현재 파일의 생략값까지 새로 읽어 직전 취소나 다른 구간의 초안과 섞이지 않게 한다. */
	function opened(next: boolean) {
		open = next;
		if (!next) return;
		source = view;
		problems = [];
		composing = false;
		const item = view.segment;
		if (!item) return;
		[first, last] = (item.range ?? [0, 1]).map(toPercent);
		scene = item.scene;
		const timing = mode === 'transition' ? item.enter : item.beats[index];
		duration = timing?.dur;
		ease = timing?.ease ?? '';
		auto = item.beats[index]?.auto;
	}

	/** 공통 검사에서 거절하면 대화창에 오류 경로를 남긴다. 바뀌지 않은 값은 이력에 쌓지 않는다. */
	function apply(op: EditJson, target?: PreviewTargetJson) {
		if (!open || !source || disabled || composing || !source.writable || !sameSelection(source, actions.current())) return;
		const result = applyEdit(source.deck, op, source.generation.sceneMetas);
		if (!result.ok) {
			problems = result.errors.map((issue) => issue.path + ' · ' + issue.message);
			return;
		}
		if (formatDeck(source.deck) === formatDeck(result.deck)) open = false;
		else if (actions.commit(op, target)) {
			open = false;
			const dropped = op.kind === 'swapScene' ? droppedValues(source.deck, result.deck) : 0;
			if (dropped) showResult(`새 모양에 없는 요소에 적용한 값 ${dropped}개를 뺐습니다.`);
		}
	}

	/** 범위를 좁혀도 무대는 새 범위 안에 둔다. 칸은 %로 받고 파일에는 0부터 1까지로 적는다. 위치가 바뀐 멈춤점은 자동으로 지우지 않는다. */
	function range() {
		if (!source?.target || !segment || typeof first !== 'number' || typeof last !== 'number' || !timingWritable(source)) return;
		if (first > last) {
			problems = ['범위의 시작은 끝보다 클 수 없습니다.'];
			return;
		}
		const [from, to] = rangeFrom([first, last], segment.range ?? [0, 1]);
		const outside = segment.beats.flatMap(({ at }, i) => at <= from || at > to ? `${i + 1}번(${percent(at)})` : []);
		if (outside.length) {
			problems = [`범위 밖에 남는 멈춤 지점이 있습니다. ${outside.join(', ')} 지점을 먼저 옮기거나 삭제하세요.`];
			return;
		}
		const progress = Math.min(to, Math.max(from, timelinePosition(segment, source.target)));
		const full = from === 0 && to === 1;
		apply({ kind: 'setRange', id: segment.id, range: full ? null : [from, to] }, { segment: segment.id, progress });
	}

	/** 숫자 0과 비워 둔 시간을 구별하며 Inspector가 쓰는 노트는 원본을 따른다. */
	function timing() {
		if (!source?.target || !segment || !timingWritable(source)) return;
		if (mode === 'transition') {
			// 종류는 시간축에서 고르고 여기서는 시간과 이징만 바꾼다
			if (!segment.enter) return;
			const enter = transitionValue(segment.enter, segment.enter.kind, duration, ease);
			apply({ kind: 'setEnter', id: segment.id, enter }, source.target);
		} else if (beat) {
			const next = { ...beat };
			if (typeof duration !== 'number') delete next.dur;
			else next.dur = duration;
			if (typeof auto !== 'number') delete next.auto;
			else next.auto = auto;
			if (!ease) delete next.ease;
			else next.ease = ease;
			const beats = segment.beats.map((item, i) => i === index ? next : item);
			const change = beatChange(segment, beats, timelinePosition(segment, source.target));
			apply(change.op, change.target);
		}
	}

	$effect(() => {
		if (open && source && !sameSelection(source, view)) open = false;
	});
</script>

<Dialog.Root bind:open onOpenChange={opened}>
	<Dialog.Trigger {disabled}>
		{#snippet child({ props })}
			{#if compact}
				<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:min-w-11" {...props} aria-label={title} {title} bind:ref={trigger}>
					<Settings2 aria-hidden="true" />
				</Button>
			{:else}
				<Button variant="ghost" size="sm" {...props} bind:ref={trigger}>{title}</Button>
			{/if}
		{/snippet}
	</Dialog.Trigger>
	<Dialog.Content class="max-h-[85dvh] overflow-y-auto" onEscapeKeydown={(event) => {
		if (composing || event.isComposing || event.keyCode === 229) event.preventDefault();
	}} onCloseAutoFocus={(event) => {
		const back = handle ?? trigger;
		handle = null;
		if (!back?.isConnected) return;
		event.preventDefault();
		back.focus({ preventScroll: true });
	}}>
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			<Dialog.Description class="break-all">
				{current?.name ?? segment?.scene}
				{#if mode === 'beat' && beat} · {percent(beat.at)}{/if}
				{#if mode === 'segment' && segment?.part} · 슬라이드 {members.length}장이 이어져 있습니다.{/if}
			</Dialog.Description>
		</Dialog.Header>
		{#if segment && source}
			{@const id = segment.id}
			{#if mode === 'segment'}
				{#if timingWritable(source)}
					<form class="grid grid-cols-2 gap-2" onsubmit={(event) => { event.preventDefault(); range(); }}>
						<label class="grid gap-1">범위 시작(%)
							<Input type="number" min="0" max="100" step="any" required bind:value={first} />
						</label>
						<label class="grid gap-1">범위 끝(%)
							<Input type="number" min="0" max="100" step="any" required bind:value={last} />
						</label>
						<div class="col-span-2 flex items-center justify-between gap-2">
							<span class="text-muted-foreground">0%부터 100%까지의 진행도</span>
							<Button type="submit" variant="outline" disabled={first === shown[0] && last === shown[1]}>범위 적용</Button>
						</div>
					</form>
				{/if}
				<div class="grid min-w-0 gap-2">
					<span>슬라이드 모양</span>
					<Select.Root type="single" bind:value={scene}>
						<Select.Trigger aria-label="슬라이드 모양" class="w-full min-w-0">
							<span class="truncate">{scenes.find((item) => item.id === scene)?.name ?? scene}</span>
						</Select.Trigger>
						<Select.Content>
							{#each choices as item (item.id)}
								<Select.Item value={item.id} label={item.name}>
									{item.name} · {item.id}
									{#if item.id !== segment.scene && (item.variantOf ?? item.id) === family} · {item.variantOf ? '변형' : '원본'}{/if}
								</Select.Item>
							{/each}
						</Select.Content>
					</Select.Root>
					{#if segment.part}
						<p class="break-words text-muted-foreground">모양을 바꾸면 이어진 슬라이드에 모두 적용됩니다. 이 슬라이드만 바꾸려면 먼저 연결을 끊으세요.</p>
					{/if}
					<div class="flex flex-wrap justify-end gap-2">
						{#if segment.part && timingWritable(source)}
							<Button variant="outline" onclick={() => apply({ kind: 'unlinkPart', id })}>연결 끊기</Button>
						{/if}
						<Button disabled={!scene || scene === segment.scene} onclick={() => apply({ kind: 'swapScene', id, scene })}>모양 바꾸기</Button>
					</div>
				</div>
			{:else}
				<form class="grid gap-3" onsubmit={(event) => { event.preventDefault(); timing(); }}
					oncompositionstart={() => composing = true} oncompositionend={() => composing = false}>
					<label class="grid gap-1">{mode === 'beat' ? '이동 시간(ms)' : '전환 시간(ms)'}
						<Input type="number" min="0" step="any" placeholder="기본값" bind:value={duration} />
					</label>
					<div class="grid gap-1">
						<span>이징</span>
						<Select.Root type="single" value={ease || 'default'} onValueChange={(v) => ease = v === 'default' ? '' : v}>
							<Select.Trigger aria-label="이징" class="w-full"><span class="truncate">{ease || '기본값'}</span></Select.Trigger>
							<Select.Content>
								<Select.Item value="default" label="기본값" />
								{#if ease && !eases.includes(ease) && ease !== 'default'}<Select.Item value={ease} label={ease} />{/if}
								{#each eases as value (value)}<Select.Item {value} label={value} />{/each}
							</Select.Content>
						</Select.Root>
					</div>
					{#if mode === 'beat'}
						<label class="grid gap-1">자동 넘김 대기 시간(ms)
							<Input type="number" min="0" step="any" placeholder="직접 넘기기" bind:value={auto} />
						</label>
						<p class="text-xs text-muted-foreground">
							{#if index === segment.beats.length - 1 && source.deck.segments.at(-1)?.id === segment.id}
								덱의 마지막 장면이라 다음 슬라이드를 추가해야 자동으로 넘어갑니다.
							{:else}
								{#if index < segment.beats.length - 1}
									이 지점에 도착한 뒤 다음 장면으로 넘어갑니다.
								{:else}
									슬라이드 쇼에서 다음 슬라이드로 넘어갑니다. 편집기 재생은 여기서 멈춥니다.
								{/if}
								비우면 발표 중 클릭으로, 0이면 즉시 넘어갑니다. 1초는 1000ms입니다.
							{/if}
						</p>
					{/if}
					<Dialog.Footer><Button type="submit">적용</Button></Dialog.Footer>
				</form>
			{/if}
			{#if problems.length}
				<div class="grid gap-1 break-all text-destructive" role="alert">
					{#each problems as problem, i (i)}<p>{problem}</p>{/each}
				</div>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
