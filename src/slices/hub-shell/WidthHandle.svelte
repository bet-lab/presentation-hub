<!--
	사이드바 너비의 손잡이. 펼친 사이드바의 오른쪽 가장자리에 서고, 끌거나 키보드로 너비를 200–420px 안에서 바꾼다.
	초점을 받으면 왼쪽·오른쪽 방향키가 한 칸씩 줄이고 늘리며, Home·End 가 가장 좁게·가장 넓게 한다(창 나누개의 키보드 규칙).
	바꾼 너비는 쿠키에 적어, 다시 읽어도 서버가 첫 그림부터 그 너비로 그린다. 아이콘 줄과 좁은 화면의 시트에는 손잡이가 없다.
-->
<script lang="ts">
	import { rememberSidebarWidth } from './sidebar-width.client.ts';
	import { SidebarWidth } from './sidebar-width.values.ts';

	let { width = $bindable(), resizing = $bindable(false) }: { width: SidebarWidth; resizing?: boolean } = $props();

	// 끌기를 시작한 포인터의 자리와 그때의 너비
	let start: { x: number; width: SidebarWidth } | null = null;

	const onpointerdown = (event: PointerEvent & { currentTarget: HTMLElement }): void => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
		event.currentTarget.focus();
		start = { x: event.clientX, width };
		resizing = true;
	};

	const onpointermove = (event: PointerEvent): void => {
		if (start === null) return;
		width = SidebarWidth.clamped(start.width.px + event.clientX - start.x);
	};

	const finish = (): void => {
		if (start === null) return;
		start = null;
		resizing = false;
		rememberSidebarWidth(width);
	};

	const KEYS: Record<string, (from: SidebarWidth) => SidebarWidth> = {
		ArrowLeft: (from) => from.narrower(),
		ArrowRight: (from) => from.wider(),
		Home: () => SidebarWidth.MIN,
		End: () => SidebarWidth.MAX
	};

	const onkeydown = (event: KeyboardEvent): void => {
		const next = KEYS[event.key];
		if (next === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
		event.preventDefault();
		width = next(width);
		rememberSidebarWidth(width);
	};
</script>

<!-- 손잡이는 가장자리 선을 가운데에 두고 양쪽으로 4px 씩 잡힌다. 가리키면 선이 짙어지고, 초점을 받으면 초점 색이 된다 -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	role="separator"
	aria-orientation="vertical"
	aria-label="사이드바 너비"
	aria-valuenow={width.px}
	aria-valuemin={SidebarWidth.MIN.px}
	aria-valuemax={SidebarWidth.MAX.px}
	tabindex="0"
	data-slot="sidebar-width-handle"
	class="absolute inset-y-0 -end-1 z-20 hidden w-2 cursor-col-resize touch-none outline-none select-none after:absolute after:inset-y-0 after:start-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-input focus-visible:after:bg-ring md:block group-data-[collapsible=icon]:hidden"
	{onpointerdown}
	{onpointermove}
	onpointerup={finish}
	onpointercancel={finish}
	onlostpointercapture={finish}
	{onkeydown}
></div>
