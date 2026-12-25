<script lang="ts">
	/** 구간 목록으로 끌어 놓을 수 있는 장면 칸 */
	import { createDraggable } from '@dnd-kit/svelte';
	import type { ComponentProps } from 'svelte';
	import { dragSensors } from './drag.client.ts';
	import SceneCell from './SceneCell.svelte';

	let props: ComponentProps<typeof SceneCell> = $props();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return 'scene:' + props.scene.id; },
		get disabled() { return !!props.disabled; }
	});
</script>

<!-- 손가락으로 쓸면 목록이 넘어가고, 누르고 있으면 집는다. -->
<SceneCell {...props} class="cursor-grab touch-pan-y touch-pinch-zoom" {@attach drag.attach} />
