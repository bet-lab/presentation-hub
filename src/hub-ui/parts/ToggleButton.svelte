<!--
	켜고 끄는 단추. 켜짐은 옅은 면, 짙은 글자, 짙은 테두리로 보인다. 화면의 주 단추(짙은 면, 흰 글자)와 헷갈리지 않는다.
	하나만 고르는 묶음에도 쓴다. 바깥에 role="group" 과 이름을 두고 단추마다 pressed 를 준다. 줄지어 선 분류에는 variant="ghost" 를 쓴다.
	손가락 화면에서는 44px 로 커진다.
-->
<script lang="ts">
	import { Button, type ButtonProps } from '$hub-ui/ui/button/index.ts';
	import { cn } from '$hub-ui/cn.ts';

	let {
		ref = $bindable(null),
		pressed,
		variant = 'outline',
		class: className,
		children,
		...rest
	}: Omit<ButtonProps, 'variant' | 'href' | 'aria-pressed'> & { pressed: boolean; variant?: 'outline' | 'ghost' } = $props();
</script>

<Button bind:ref {variant} aria-pressed={pressed}
	class={cn('[@media(hover:none)]:min-h-11', pressed ? 'border-input bg-accent text-accent-foreground hover:bg-accent dark:bg-accent dark:hover:bg-accent' : 'dark:bg-transparent', className)}
	{...rest}>{@render children?.()}</Button>
