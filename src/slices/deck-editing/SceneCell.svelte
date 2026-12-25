<script lang="ts">
	/** 고를 장면 한 칸. 그림을 받지 못해도 이름으로 고른다. 영문 id는 title과 검색에만 쓴다. */
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import ScenePicture from './ScenePicture.svelte';
	import type { Shot } from './take-view.client.ts';

	let { scene, shot, class: extra, ...rest }: HTMLButtonAttributes & { scene: { id: string; name: string }; shot: Shot } = $props();
</script>

<button type="button" class={['grid w-full gap-1 rounded-md p-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60', extra]}
	data-scene-id={scene.id} title={scene.name + ' · ' + scene.id} {...rest}>
	<ScenePicture {shot} />
	<span class="block min-w-0 truncate font-medium">{scene.name}</span>
</button>
