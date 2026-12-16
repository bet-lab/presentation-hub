<!-- 단축키 표. 허브 틀이 듣는 단축키를 모두 보인다. 줄은 shortcuts.ts 의 목록 그대로다 -->
<script lang="ts">
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import { SHORTCUTS } from './shortcuts.ts';

	let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="gap-2 shadow-lg ring-border">
		<Dialog.Header>
			<Dialog.Title class="font-semibold">단축키</Dialog.Title>
			<Dialog.Description class="sr-only">이 화면에서 쓰는 단축키입니다.</Dialog.Description>
		</Dialog.Header>
		<!-- 줄 사이를 선으로 가른다. 표의 줄과 같은 높이다 -->
		<dl class="grid divide-y border-y">
			{#each SHORTCUTS as shortcut (shortcut.id)}
				<div class="flex h-row items-center justify-between gap-4">
					<dt class="truncate">{shortcut.label}</dt>
					<dd class="flex shrink-0 items-center gap-1">
						{#each shortcut.keys as key (key)}
							<Kbd class="border bg-background text-3xs">{key}</Kbd>
						{/each}
					</dd>
				</div>
			{/each}
		</dl>
	</Dialog.Content>
</Dialog.Root>
