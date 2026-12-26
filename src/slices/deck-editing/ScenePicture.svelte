<script lang="ts">
	/** 장면의 미리보기 그림. 화면에 보일 때만 받고, 받지 못해도 옆의 이름으로 고를 수 있다. */
	import ImageOff from '@lucide/svelte/icons/image-off';
	import { shelf } from './picture-shelf.svelte.ts';
	import type { Shot } from './take-view.client.ts';

	let { shot }: { shot: Shot } = $props();
	let seen = $state(false);
	const url = $derived(shelf.get(shot.key));

	$effect(() => { if (url !== undefined) return shelf.hold(shot.key); });
	$effect(() => { if (seen && url === undefined) return shelf.want(shot, 'seen'); });

	function watch(node: HTMLElement) {
		const observer = new IntersectionObserver((entries) => { seen = !!entries.at(-1)?.isIntersecting; });
		observer.observe(node);
		return () => observer.disconnect();
	}
</script>

<!-- 장면의 그림은 덱의 비율과 관계없이 늘 16:9다. 누르는 동안 그림이 바뀌어도 누른 대상은 단추다. -->
<span class="pointer-events-none grid aspect-video w-full place-items-center overflow-hidden border border-stage-line bg-canvas"
	data-scene-picture={url === undefined ? shelf.failed(shot.key) ? 'failed' : 'waiting' : 'drawn'} {@attach watch}>
	{#if url !== undefined}
		<img src={url} alt="" decoding="sync" draggable="false" class="block size-full" width="1280" height="720" />
	{:else if shelf.failed(shot.key)}
		<ImageOff size={14} aria-hidden="true" class="text-muted-foreground" />
	{/if}
</span>
