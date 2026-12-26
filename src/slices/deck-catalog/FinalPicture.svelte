<!-- 최종본의 첫 화면. 보관할 때 찍은 그림이라 그 뒤로 바뀌지 않는다. -->
<script lang="ts">
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import { resolve } from '$app/paths';

	let { final }: { final: { id: string; cover: boolean } } = $props();
</script>

<div class="relative aspect-video w-full overflow-hidden bg-canvas ring-1 ring-stage-line" data-final-picture={final.cover ? 'drawn' : 'none'}>
	{#if final.cover}
		<img src={resolve('/finals/[id]/cover', { id: final.id })} alt="" loading="lazy" class="pointer-events-none block size-full object-contain" />
	{:else}
		<PresentationIcon class="absolute inset-0 m-auto size-6 text-muted-foreground" aria-hidden="true" />
	{/if}
</div>
