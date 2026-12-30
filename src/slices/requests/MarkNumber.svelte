<script lang="ts">
	import { numberSide } from './place.client.ts';

	/** 그림에서 차지하는 자리(%). 글의 번호는 바깥에 그린 둘레까지 피한다. */
	let { label, at, text = false }: { label: string; at: { x: number; y: number; w: number; h: number }; text?: boolean } = $props();
	// 둘레의 테두리(2px) 바깥에 붙인다
	const sides = { left: '-top-0.5 right-full mr-0.5', above: '-left-0.5 bottom-full mb-0.5', inside: '-top-0.5 -left-0.5' };

	// 글의 왼쪽과 위가 좁으면 오른쪽, 긴 첫 줄이면 아래에 둔다. 20×16px 번호와 글 사이에 6px를 남긴다.
	const side = $derived(at.x >= 10 ? 'left' : at.y >= 20 ? 'above' : at.x + at.w <= 90 ? 'right' : 'below');
	const x = $derived(side === 'left' ? '-26px' : side === 'right' ? '100% + 6px' : '0px');
	const y = $derived(side === 'above' ? '-22px' : side === 'below' ? '100% + 6px' : '0px');
</script>

<span class={['absolute bg-selected px-0.5 text-xs leading-none font-semibold text-background',
	text ? 'grid h-4 w-5 place-items-center' : sides[numberSide(at)]]}
	style:left={text ? `clamp(${-at.x}cqw, ${x}, ${100 - at.x}cqw - 20px)` : undefined}
	style:top={text ? `clamp(${-at.y}cqh, ${y}, ${100 - at.y}cqh - 16px)` : undefined}
	data-mark-number>{label}</span>
