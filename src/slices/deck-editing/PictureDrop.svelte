<!--
	파일을 끌어 무대 위에 왔을 때의 커서와 안내. 받을 수 있을 때만 받는다는 커서를 보이고, 받을 수 없으면 그 까닭을 적는다.
	무대를 덮은 것(재생, 버전 미리보기, 요청)이 무엇이든 무대의 상자가 끌기를 듣는다. 직접 조작하는 동안에는 넣은 문서가 듣는다.
-->
<script lang="ts">
	import Ban from '@lucide/svelte/icons/ban';
	import ImageDown from '@lucide/svelte/icons/image-down';

	let { host, player, closed, problem, making, drop, refuse }: {
		/** 끌기를 듣는 무대의 상자 */
		host: HTMLElement | undefined;
		/** 직접 조작하는 동안 끌기를 듣는 넣은 문서의 뿌리 */
		player: HTMLElement | null | undefined;
		/** 지금 무대가 그림을 받을 수 없는 까닭 */
		closed: string;
		/** 끌고 있는 것을 넣을 수 없는 까닭 */
		problem(files: { type: string }[]): string;
		/** 새 상자를 만든다. 아니면 있는 그림을 바꾼다 */
		making: boolean;
		drop(event: DragEvent, files: File[]): void;
		refuse(reason: string): void;
	} = $props();
	let hint = $state.raw<{ reason: string } | null>(null);
	let entered: EventTarget | null = null;

	const hasFiles = ({ dataTransfer }: DragEvent) => !!dataTransfer?.types.includes('Files');

	function over(event: DragEvent) {
		if (!hasFiles(event) || !event.dataTransfer) return;
		event.preventDefault();
		const files = [...event.dataTransfer.items].filter(({ kind }) => kind === 'file');
		const reason = closed || problem(files);
		event.dataTransfer.dropEffect = reason ? 'none' : 'copy';
		if (hint?.reason !== reason) hint = { reason };
	}
	function enter(event: DragEvent) {
		entered = event.target;
		over(event);
	}
	function leave({ target, clientX: x, clientY: y }: DragEvent, { left, top, right, bottom }: DOMRect) {
		// 안쪽의 다른 요소로 넘어갈 때는 그 요소의 dragenter가 먼저 온다.
		if (target !== entered) return;
		const reason = hint?.reason;
		entered = hint = null;
		// 받지 않겠다고 한 자리에 놓으면 drop 대신 놓은 자리가 적힌 dragleave가 온다. 까닭은 이때 알린다.
		if (reason && x > left && x < right && y > top && y < bottom) refuse(reason);
	}
	function dropped(event: DragEvent) {
		if (!hasFiles(event) || !event.dataTransfer) return;
		event.preventDefault();
		entered = hint = null;
		if (closed) refuse(closed);
		else drop(event, [...event.dataTransfer.files]);
	}

	function listen(box: HTMLElement | null | undefined) {
		if (!box) return;
		const events = new AbortController();
		const { signal } = events;
		box.addEventListener('dragenter', enter, { signal });
		box.addEventListener('dragover', over, { signal });
		box.addEventListener('dragleave', (event) => leave(event, box.getBoundingClientRect()), { signal });
		box.addEventListener('drop', dropped, { signal });
		return () => events.abort();
	}
	$effect(() => listen(host));
	$effect(() => listen(player));
</script>

{#if hint}
	<div class={['pointer-events-none absolute inset-0 grid place-items-center p-3 outline-3 -outline-offset-3', hint.reason ? 'outline-dashed outline-warning' : 'outline-selected']} data-picture-drop={hint.reason ? 'no' : 'yes'}>
		<!-- 슬라이드의 색은 허브의 밝기를 따르지 않는다. 바탕과 반대색 테두리를 함께 써서 어느 슬라이드 위에서나 떠 보이게 한다 -->
		<p class={['flex items-center gap-2 rounded-md border-2 border-background px-3 py-2 text-sm font-medium text-background shadow-lg', hint.reason ? 'bg-warning' : 'bg-foreground']}>
			{#if hint.reason}<Ban class="size-4 shrink-0" aria-hidden="true" />{:else}<ImageDown class="size-4 shrink-0" aria-hidden="true" />{/if}
			<span class="text-balance break-keep">{hint.reason || (making ? '여기에 놓으면 그림 상자를 만듭니다.' : '여기에 놓으면 그림을 바꿉니다.')}</span>
		</p>
	</div>
{/if}
