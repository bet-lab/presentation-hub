<script lang="ts">
	import MarkNumber from './MarkNumber.svelte';
	import { markName } from './object.values.ts';
	import { projection, type Picture } from './pin.client.ts';
	import type { MarkJson } from './request.wire.ts';

	/** 발표 화면에서 번호를 붙여 남긴 요청의 자리들이다. 보이기만 하고 고치지 않는다 */
	let { picture, marks, active }: { picture: Picture; marks: readonly MarkJson[]; active?: number } = $props();
</script>

<div class="pointer-events-none absolute inset-0 z-2" aria-hidden="true" data-pin-marks>
	{#each marks as { n, region } (n)}
		{@const box = projection(picture.layout, region)}
		<span data-pin-number={n} class={['absolute border-2 border-selected', active === n && 'ring-2 ring-background', active && active !== n && 'opacity-20']} style:left={box.x + '%'} style:top={box.y + '%'} style:width={box.w + '%'} style:height={box.h + '%'}>
			<MarkNumber label={markName(n)} at={box} />
		</span>
	{/each}
</div>
