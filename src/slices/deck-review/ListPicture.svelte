<!-- 목록의 작은 그림. 목록에서 보일 때 받기 시작하고, 받지 못하면 빈 자리로 둔다. 이름은 옆의 글이 맡는다 -->
<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import type { Pictures } from './picture-queue.client.ts';

	let { pictures, src, ratio, faded }: { pictures: Pictures; src: string | null | undefined; ratio: string; faded: boolean } = $props();
	let near = $state(false);
	let drawn = $state.raw<{ src: string; url: string } | null>(null);
	/** 덱을 다시 여는 동안에는 앞 그림을 두고, 새 그림의 주소가 나오면 받을 때까지 비운다. */
	const url = $derived(drawn && (src === undefined || src === drawn.src) ? drawn.url : '');

	const watch: Attachment = (box) => {
		const observer = new IntersectionObserver((entries) => { if (entries.some(({ isIntersecting }) => isIntersecting)) near = true; });
		observer.observe(box);
		return () => observer.disconnect();
	};
	$effect(() => {
		const target = src;
		return near && target ? pictures.want(target, 2, (result) => { if (typeof result !== 'string') drawn = { src: target, url: result.url }; }) : undefined;
	});
</script>

<span class="block overflow-hidden bg-canvas ring-1 ring-stage-line" style:aspect-ratio={ratio} {@attach watch}>
	{#if url}<img src={url} alt="" class={['size-full', faded && 'opacity-45']} draggable="false" />{/if}
</span>
