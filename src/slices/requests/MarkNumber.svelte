<script lang="ts">
	import { numberSide } from './place.client.ts';

	/** 둘레에 붙이는 번호(①). 요청 글의 번호와 같은 글자다. at은 그 둘레가 그림에서 시작하는 자리(%)다 */
	let { label, at }: { label: string; at: { x: number; y: number } } = $props();
	// 둘레의 테두리(2px) 바깥에 붙인다
	const sides = { left: '-top-0.5 right-full mr-0.5', above: '-left-0.5 bottom-full mb-0.5', inside: '-top-0.5 -left-0.5' };
</script>

<span class={['absolute bg-selected px-0.5 text-xs leading-none font-semibold text-background', sides[numberSide(at)]]} data-mark-number>{label}</span>
