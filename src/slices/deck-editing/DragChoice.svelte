<script lang="ts">
	/** 편집기의 슬라이드 목록으로 끌어 놓을 수 있는 칸. 칸의 단추는 cell이 그리고, 받은 속성을 그 단추에 펼친다. */
	import { createDraggable } from '@dnd-kit/svelte';
	import type { Snippet } from 'svelte';
	import { createAttachmentKey } from 'svelte/attachments';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { dragSensors } from './drag.client.ts';

	let { id, disabled, cell }: { id: string; disabled: boolean; cell: Snippet<[HTMLButtonAttributes]> } = $props();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return id; },
		get disabled() { return disabled; }
	});
	// 손가락으로 쓸면 목록이 넘어가고, 누르고 있으면 집는다.
	const held: HTMLButtonAttributes = { class: 'cursor-grab touch-pan-y touch-pinch-zoom', [createAttachmentKey()]: drag.attach };
</script>

{@render cell(held)}
