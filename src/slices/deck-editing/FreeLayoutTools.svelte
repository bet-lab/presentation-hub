<script lang="ts">
	import { untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Grid2x2, BringToFront, SendToBack } from '@lucide/svelte';
	import type { BoxPick, EditorPart } from './editor.client.ts';
	import { shownBoxes, type Box } from './free-layout.client.ts';
	import { bindLayoutTools, drawing } from './free-layout-input.client.ts';
	import type { Rect } from './free-layout.wire.ts';

	let { view, actions, frame, blocked, picked = $bindable(), box = $bindable(null), busy = $bindable(false) }: EditorPart & {
		frame: HTMLIFrameElement; blocked: boolean; picked: BoxPick | null; busy?: boolean;
		/** 지금 고른 상자. 고른 것을 풀면 null이다 */
		box?: number | null;
	} = $props();
	let controls = $state.raw<ReturnType<typeof bindLayoutTools>>(null);
	let selection = $state.raw<{ pick: number | null; rect: Rect | null; grid: boolean }>({ pick: null, rect: null, grid: false });
	const result = $derived(drawing(view));
	const boxes = $derived(result && view.segment ? shownBoxes(view.segment, result.progress) : []);
	const current = $derived(boxes.find(({ index }) => index === selection.pick)?.box);
	const rect = $derived(selection.rect ?? current);
	const locked = $derived(!view.writable || !result || !controls);
	const fields = [['x', '가로 위치'], ['y', '세로 위치'], ['width', '폭'], ['height', '높이']] as const;

	$effect(() => {
		const element = frame;
		const commands = actions;
		const binding = blocked ? null : untrack(() => bindLayoutTools(element, commands, (next) => {
			const { segment } = next;
			// 무대에서 고른 상자가 바뀔 때만 속성 목록에 알린다. 선택을 푼 것은 목록을 옮기지 않는다.
			if (segment && next.pick !== null && next.pick !== selection.pick) picked = { segment, index: next.pick, by: 'stage' };
			selection = next;
			box = next.pick;
		}, (value) => busy = value));
		controls = binding;
		return () => { binding?.dispose(); busy = false; box = null; };
	});
	$effect(() => {
		const next = view, binding = controls;
		untrack(() => binding?.sync(next));
	});
	$effect(() => {
		const next = picked, binding = controls;
		if (next?.by === 'list' && next.segment === untrack(() => view.segment?.id)) untrack(() => binding?.choose(next.index));
	});

	function label(box: Box) {
		if (box.kind === 'text') return '글 · ' + String(box.text).slice(0, 26);
		if (box.kind === 'shape') return box.shape === 'ellipse' ? '타원' : '사각형';
		return (box.kind === 'image' ? '그림' : '영상') + (box.alt ? ' · ' + String(box.alt).slice(0, 26) : '');
	}

	function edit(input: HTMLInputElement, field: keyof Rect) {
		controls?.change(field, input.valueAsNumber);
		input.value = rect ? String(rect[field]) : '';
	}
</script>

<div data-slot="free-layout-tools" data-picked={selection.pick ?? undefined} role="group" aria-label="자유 배치" class="@container flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
	<select
		class="h-control w-36 min-w-0 max-w-full truncate rounded-md border border-input bg-background px-2 text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
		aria-label="상자 선택" disabled={locked || !boxes.length} value={selection.pick ?? ''}
		onchange={(event) => controls?.choose(event.currentTarget.value === '' ? null : Number(event.currentTarget.value))}
	>
		<option value="">상자 선택</option>
		{#each boxes as { box, index } (index)}
			<option value={index}>{index + 1}. {label(box)}</option>
		{/each}
	</select>
	<Button variant={selection.grid ? 'secondary' : 'outline'} disabled={locked} aria-pressed={selection.grid}
		title="8px 격자에 맞춤" onclick={() => controls?.snap()}><Grid2x2 />격자 맞춤</Button>
	<Button variant="outline" aria-label="뒤로 보내기" title="뒤로 보내기" disabled={locked || !selection.pick}
		onclick={() => controls?.layer(-1)}><SendToBack /></Button>
	<Button variant="outline" aria-label="앞으로 가져오기" title="앞으로 가져오기"
		disabled={locked || selection.pick === null || !Array.isArray(view.segment?.props.boxes) || selection.pick >= view.segment.props.boxes.length - 1}
		onclick={() => controls?.layer(1)}><BringToFront /></Button>
	<div class="grid min-w-0 grid-cols-2 gap-1.5 @md:grid-cols-4">
		{#each fields as [field, name] (field)}
			<label class="flex items-center justify-end gap-1 whitespace-nowrap text-muted-foreground">
				{field === 'x' ? 'X' : field === 'y' ? 'Y' : name}
				<Input type="number" step="any" aria-label={name} disabled={locked || !rect}
					class="w-20 px-1.5 text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
					value={rect && Number(rect[field].toFixed(2))}
					onchange={(event) => edit(event.currentTarget, field)}
					onkeydown={(event) => {
						if (event.isComposing || event.keyCode === 229) return;
						if (event.key === 'Escape') {
							event.preventDefault();
							event.stopPropagation();
							event.currentTarget.value = rect ? String(rect[field]) : '';
						} else if (event.key === 'Enter') event.currentTarget.blur();
						else if ((event.metaKey || event.ctrlKey) && event.code === 'KeyS') edit(event.currentTarget, field);
					}} />
			</label>
		{/each}
	</div>
</div>
