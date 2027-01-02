<script lang="ts">
	import { untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import { Group, Ungroup, Grid2x2, BringToFront, SendToBack, SquareDashedMousePointer } from '@lucide/svelte';
	import type { GroupAction } from './box-groups.client.ts';
	import { onApple, shortcut } from './editor-clipboard.client.ts';
	import AlignMenu from './AlignMenu.svelte';
	import type { BoxPick, EditorPart } from './editor.client.ts';
	import type { HeldBoxes } from './box-choice.client.ts';
	import { bindLayoutTools, drawing } from './free-layout-input.client.ts';
	import type { Rect } from './free-layout.wire.ts';
	import { lookOwner } from './take-view.client.ts';

	let { view, actions, frame, blocked, write, picked = $bindable(), box = $bindable(null), held = $bindable(null), busy = $bindable(false) }: EditorPart & {
		frame: HTMLIFrameElement; blocked: boolean; picked: BoxPick | null; busy?: boolean;
		/** 두 번 누른 글 상자의 글을 고치러 간다 */
		write(index: number): void;
		/** 무대에서 마지막에 고른 상자. 고른 것을 풀면 null이다 */
		box?: number | null;
		/** 보이지 않는 것까지 고른 상자들. 재생처럼 입력을 잠깐 놓은 동안에도 남는다 */
		held?: HeldBoxes | null;
	} = $props();
	type Selection = { later: number; groupAction: GroupAction | null; picks: readonly number[]; aim: readonly number[]; rect: Rect | null; grid: boolean; several: boolean };
	const none: Selection = { later: 0, groupAction: null, picks: [], aim: [], rect: null, grid: false, several: false };
	let controls = $state.raw<ReturnType<typeof bindLayoutTools>>(null);
	let selection = $state.raw(none);
	const result = $derived(drawing(view));
	const locked = $derived(!view.writable || !result || !controls);
	const boxes = $derived(view.segment?.props.boxes);
	const last = $derived(Array.isArray(boxes) ? boxes.length - 1 : -1);
	const count = $derived(selection.picks.length);
	// 글 확정 뒤 새 그림이 오기 전에는 정렬이 먼저 새 선택을 안다.
	const multiple = $derived(count > 1 ? count : selection.aim.length);
	/** 앞뒤 순서는 하나씩 바꾼다 */
	const one = $derived(count === 1 ? selection.picks[0] : null);
	/** 끄는 동안의 자리와 크기. 적어 고치는 칸은 속성에만 있고 놓을 때까지 바뀌지 않는다 */
	const status = $derived.by(() => {
		if (multiple > 1) return multiple + (selection.groupAction === 'ungroup' ? '개 묶음' : '개 선택');
		if (!selection.rect) return '';
		const { x, y, width, height } = selection.rect;
		return `X ${Math.round(x)} Y ${Math.round(y)} · ${Math.round(width)}×${Math.round(height)}`;
	});
	const touch = '[@media(hover:none)]:h-11';
	/** 무대에 전한 목록의 선택 */
	let heard: BoxPick | null = null;
	const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((index, at) => index === b[at]);

	$effect(() => {
		const element = frame;
		const commands = actions;
		const binding = blocked ? null : untrack(() => bindLayoutTools(element, commands, (next) => {
			const { segment, picks } = next;
			const index = picks.at(-1);
			// 무대에서 고른 상자가 바뀔 때만 속성 목록에 알린다. 선택을 푼 것은 목록을 옮기지 않는다.
			if (segment && index !== undefined && !same(picks, selection.picks)) picked = { segment, index, others: picks.slice(0, -1), by: 'stage' };
			// 함께 고른 것을 풀었으면 속성에 열어 둔 하나만 남긴다. 아직 전하지 않은 목록의 선택은 푼 것이 아니다.
			else if (!next.chosen.length && picked?.segment === segment && picked?.others?.length && (picked.by === 'stage' || picked === heard)) picked = { ...picked, others: [], by: 'stage' };
			selection = next;
			box = index ?? null;
			const row = commands.current().segment;
			held = segment && row?.id === segment && next.chosen.length ? { segment, owner: lookOwner(row), indexes: next.chosen, items: next.items, outside: next.outside } : null;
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
		return () => { binding?.dispose(); busy = false; box = null; selection = none; };
	});
	/** 고른 상자를 푼다 */
	export const clear = () => controls?.choose([]);
	export const group = (how: GroupAction) => controls?.group(how);
	$effect(() => {
		const next = view, binding = controls;
		untrack(() => binding?.sync(next));
	});
	$effect(() => {
		const next = picked, binding = controls;
		if (next?.by !== 'list' || next.segment !== untrack(() => view.segment?.id)) return;
		if (binding) heard = next;
		untrack(() => binding?.choose([...next.others ?? [], next.index]));
	});
</script>

<div data-slot="free-layout-tools" data-picked={selection.picks.join(' ') || undefined} role="group" aria-label="자유 배치" class="relative flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
	{#if selection.later}
		<p role="status" class="pointer-events-none absolute right-0 bottom-full z-10 mb-1 rounded-md border bg-popover px-2 py-1 text-popover-foreground shadow-sm">
			나중에 나타나는 상자 {selection.later}개도 함께 움직입니다.
		</p>
	{/if}
	<Button variant={selection.grid ? 'secondary' : 'outline'} class={touch} disabled={locked} aria-pressed={selection.grid}
		title="8px 격자에 맞춤" onclick={() => controls?.snap()}><Grid2x2 />격자 맞춤</Button>
	<Button variant="outline" class={touch} disabled={locked || !one} title={count > 1 ? '앞뒤 순서는 하나만 골라 바꿉니다' : undefined} onclick={() => controls?.layer(-1)}><SendToBack />뒤로 보내기</Button>
	<Button variant="outline" class={touch} disabled={locked || one === null || one >= last} title={count > 1 ? '앞뒤 순서는 하나만 골라 바꿉니다' : undefined}
		onclick={() => controls?.layer(1)}><BringToFront />앞으로 가져오기</Button>
	<ToggleButton pressed={selection.several} disabled={locked} title="누르는 상자마다 더하거나 뺍니다 (Shift를 누른 채 눌러도 같습니다)"
		onclick={() => controls?.gather()}><SquareDashedMousePointer />여러 개 고르기</ToggleButton>
	<AlignMenu count={selection.aim.length} grouped={count > 1 && selection.groupAction !== 'group'} align={(edge, base) => controls?.align(edge, base)} distribute={(axis) => controls?.distribute(axis)} />
	<Button variant="outline" class={touch} disabled={locked || !selection.groupAction}
		title={selection.groupAction === 'ungroup' ? `묶음 풀기 (${onApple() ? '⇧⌘G' : 'Ctrl+Shift+G'})` :
			selection.groupAction ? `상자 묶기 (${shortcut('G')})` : count > 1 ? '기존 묶음을 먼저 풀어 주세요' : '상자를 두 개 이상 고르세요'}
		onclick={() => selection.groupAction && group(selection.groupAction)}>
		{#if selection.groupAction === 'ungroup'}<Ungroup />풀기{:else}<Group />묶기{/if}
	</Button>
	<!-- 끄는 동안 줄이 늘면 무대의 크기가 바뀌어 끌기가 끊긴다. 남은 자리만 쓰고 자리를 요구하지 않는다. -->
	<p class="min-w-0 flex-1 basis-0 truncate text-right text-2xs tabular-nums text-muted-foreground" role={multiple > 1 ? 'status' : undefined} data-layout-dragged>{status}</p>
</div>
