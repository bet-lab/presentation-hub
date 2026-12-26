<!--
	대화 상자의 창. 오른쪽 위에 「닫기」 단추를 둔다.
	아래에 「취소」나 「닫기」 단추가 따로 있는 창은 `closable={false}` 를 준다. 닫는 단추는 창마다 하나다.
	닫을 수 없는 동안에는 `held` 를 주어 그 단추를 끈다.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import XIcon from '@lucide/svelte/icons/x';
	import { cn } from '$hub-ui/cn.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';

	let { ref = $bindable(null), class: className, closable = true, held = false, children, ...rest }:
		Omit<ComponentProps<typeof Dialog.Content>, 'showCloseButton'> & { closable?: boolean; held?: boolean } = $props();
</script>

<Dialog.Content bind:ref showCloseButton={false} {...rest}
	class={cn('[@media(hover:none)]:[&_:is([data-slot=button],[data-slot=dialog-close])]:min-h-11 [@media(hover:none)]:[&_[data-slot=input]]:min-h-11',
		closable && '[&_[data-slot=dialog-header]]:pr-8', className)}>
	{@render children()}
	{#if closable}
		<Dialog.Close>
			{#snippet child({ props })}
				<Button variant="ghost" size="icon-sm" aria-label="닫기" disabled={held} {...props}
					class="absolute top-3.5 right-3.5 [@media(hover:none)]:top-1 [@media(hover:none)]:right-1 [@media(hover:none)]:size-11">
					<XIcon aria-hidden="true" />
				</Button>
			{/snippet}
		</Dialog.Close>
	{/if}
</Dialog.Content>
