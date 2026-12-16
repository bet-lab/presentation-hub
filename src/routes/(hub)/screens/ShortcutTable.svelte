<!-- 단축키 표. 허브 틀이 듣는 단축키를 모두 보인다. 줄은 shortcuts.ts 의 목록 그대로다 -->
<script lang="ts">
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import { SHORTCUTS } from './shortcuts.ts';

	let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="gap-2 text-sm shadow-lg">
		<Dialog.Header>
			<Dialog.Title class="text-lg font-semibold">단축키</Dialog.Title>
			<Dialog.Description class="sr-only">이 화면에서 쓰는 단축키입니다.</Dialog.Description>
		</Dialog.Header>
		<dl class="grid border-t border-foreground">
			{#each SHORTCUTS as shortcut (shortcut.id)}
				<div class="flex h-row items-center justify-between gap-4 border-b">
					<dt class="truncate">{shortcut.label}</dt>
					<dd class="flex shrink-0 items-center gap-1">
						{#each shortcut.keys as key (key)}
							<Kbd class="font-mono text-2xs">{key}</Kbd>
						{/each}
					</dd>
				</div>
			{/each}
		</dl>
	</Dialog.Content>
</Dialog.Root>
