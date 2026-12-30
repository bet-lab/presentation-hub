<script lang="ts">
	import { untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Grid2x2, BringToFront, SendToBack } from '@lucide/svelte';
	import type { BoxPick, EditorPart } from './editor.client.ts';
	import { bindLayoutTools, drawing } from './free-layout-input.client.ts';
	import type { Rect } from './free-layout.wire.ts';

	let { view, actions, frame, blocked, write, picked = $bindable(), box = $bindable(null), held = $bindable(null), busy = $bindable(false) }: EditorPart & {
		frame: HTMLIFrameElement; blocked: boolean; picked: BoxPick | null; busy?: boolean;
		/** 두 번 누른 글 상자의 글을 고치러 간다 */
		write(index: number): void;
		/** 지금 고른 상자. 고른 것을 풀면 null이다 */
		box?: number | null;
		/** 보이지 않는 것까지 고른 상자와 그 구간. 재생처럼 입력을 잠깐 놓은 동안에도 남는다 */
		held?: { segment: string; index: number } | null;
	} = $props();
	let controls = $state.raw<ReturnType<typeof bindLayoutTools>>(null);
	let selection = $state.raw<{ pick: number | null; rect: Rect | null; grid: boolean }>({ pick: null, rect: null, grid: false });
	const result = $derived(drawing(view));
	const locked = $derived(!view.writable || !result || !controls);
	const boxes = $derived(view.segment?.props.boxes);
	const last = $derived(Array.isArray(boxes) ? boxes.length - 1 : -1);
	/** 끄는 동안의 자리와 크기. 적어 고치는 칸은 속성에만 있고 놓을 때까지 바뀌지 않는다 */
	const dragged = $derived.by(() => {
		if (!selection.rect) return '';
		const { x, y, width, height } = selection.rect;
		return `X ${Math.round(x)} · Y ${Math.round(y)} · ${Math.round(width)} × ${Math.round(height)}`;
	});
	const touch = '[@media(hover:none)]:h-11';

	$effect(() => {
		const element = frame;
		const commands = actions;
		const binding = blocked ? null : untrack(() => bindLayoutTools(element, commands, (next) => {
			const { segment } = next;
			// 무대에서 고른 상자가 바뀔 때만 속성 목록에 알린다. 선택을 푼 것은 목록을 옮기지 않는다.
			if (segment && next.pick !== null && next.pick !== selection.pick) picked = { segment, index: next.pick, by: 'stage' };
			selection = next;
			box = next.pick;
			held = segment && next.chosen !== null ? { segment, index: next.chosen } : null;
			// 무대가 놓은 번호를 목록만 붙들고 있으면 보이지 않는 다른 상자가 고른 것처럼 열려 있다.
			if (next.lost !== null && picked?.segment === segment && picked?.index === next.lost) picked = null;
		}, (value) => busy = value, (index) => {
			// 이 상자를 고른 뒤 목록에서 다른 상자를 열었을 수 있다.
			const { segment } = commands.current();
			if (segment) picked = { segment: segment.id, index, by: 'stage' };
			write(index);
		}));
		controls = binding;
		// 다시 묶은 입력은 고른 상자와 격자 없이 시작한다
		return () => { binding?.dispose(); busy = false; box = null; selection = { pick: null, rect: null, grid: false }; };
	});
	/** 고른 상자를 푼다 */
	export const clear = () => controls?.choose(null);
	$effect(() => {
		const next = view, binding = controls;
		untrack(() => binding?.sync(next));
	});
	$effect(() => {
		const next = picked, binding = controls;
		if (next?.by === 'list' && next.segment === untrack(() => view.segment?.id)) untrack(() => binding?.choose(next.index));
	});
</script>

<div data-slot="free-layout-tools" data-picked={selection.pick ?? undefined} role="group" aria-label="자유 배치" class="@container flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
	<Button variant={selection.grid ? 'secondary' : 'outline'} class={touch} disabled={locked} aria-pressed={selection.grid}
		title="8px 격자에 맞춤" onclick={() => controls?.snap()}><Grid2x2 />격자 맞춤</Button>
	<Button variant="outline" class={touch} disabled={locked || !selection.pick} onclick={() => controls?.layer(-1)}><SendToBack />뒤로 보내기</Button>
	<Button variant="outline" class={touch} disabled={locked || selection.pick === null || selection.pick >= last}
		onclick={() => controls?.layer(1)}><BringToFront />앞으로 가져오기</Button>
	{#if dragged}<p class="ml-auto hidden tabular-nums text-muted-foreground @md:block" data-layout-dragged>{dragged}</p>{/if}
</div>
