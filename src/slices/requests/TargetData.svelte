<script lang="ts">
	import ObjectData from './ObjectData.svelte';
	import { markName, objectName } from './object.values.ts';
	import type { RequestTargetJson } from './request.wire.ts';

	/** 저장된 요청이 가리킨 물체의 자료. 번호로 가리켰으면 번호마다 적는다 */
	let { target }: { target: RequestTargetJson } = $props();
	const picked = $derived('segment' in target ? target : null);
</script>

{#if picked?.object}<ObjectData object={picked.object} />{/if}
{#each picked?.marks ?? [] as { n, object: marked } (n)}
	{#if marked}
		<div data-pin-mark={n}>
			<p class="text-2xs">{markName(n)} {objectName(marked)}</p>
			<ObjectData object={marked} />
		</div>
	{/if}
{/each}
