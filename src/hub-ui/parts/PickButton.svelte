<!--
	카드의 오른쪽 위에 놓는 고르기 단추. 카드의 부모에 group 과 relative 를 준다. 마우스를 카드에 올리거나 하나라도 고르면 보이고, 손가락
	화면에서는 늘 보인다.
-->
<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import { cn } from '$hub-ui/cn.ts';

	let { label, pressed, picking, class: className, onclick }: {
		label: string;
		pressed: boolean;
		/** 고른 것이 하나라도 있다 */
		picking: boolean;
		class?: string;
		onclick(): void;
	} = $props();
</script>

<!-- 누르는 자리는 보이는 칸보다 넓다. 손가락 화면에서는 44px 이다. 고른 칸의 밝은 테두리는 어두운 그림 위에서도 칸이 보이게 한다 -->
<button type="button" aria-label={label} aria-pressed={pressed} {onclick} data-pick
	class={cn('absolute top-0 right-0 grid size-9 cursor-pointer place-items-center outline-none [@media(hover:none)]:size-11',
		'[&:focus-visible>span]:ring-2 [&:focus-visible>span]:ring-ring focus-visible:opacity-100',
		!pressed && !picking && 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100', className)}>
	<span class={['grid size-6 place-items-center rounded-sm border shadow-xs',
		pressed ? 'border-background bg-primary text-primary-foreground' : 'bg-background text-muted-foreground']}>
		<CheckIcon class={['size-4', !pressed && 'opacity-40']} aria-hidden="true" />
	</span>
</button>
