<!-- 받지 못한 그림이 있을 때만 나오는 단추 -->
<script lang="ts">
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { shelf } from './picture-shelf.svelte.ts';
	import type { Shot } from './take-view.client.ts';

	let { shots, after }: {
		shots: readonly (Shot | null)[];
		/** 누른 단추가 사라진 뒤 초점을 받을 자리로 옮긴다 */
		after?(): void;
	} = $props();
	const failed = $derived(shots.flatMap((shot) => shot && shelf.failed(shot.key) ? [shot.key] : []));
</script>

{#if failed.length}
	<Button variant="ghost" size="sm" class="[@media(hover:none)]:min-h-11" data-retry-pictures
		onclick={() => { for (const key of failed) shelf.retry(key); after?.(); }}><RotateCw aria-hidden="true" />그림 다시 받기</Button>
{/if}
