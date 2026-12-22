<!-- 단축키 표. 지금 페이지에서 듣는 단축키를 모두 보인다. 줄은 단축키 표(shortcuts.values.ts)의 차례 그대로다 -->
<script lang="ts">
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import type { ModifierKeyLabel } from './shortcuts.values.ts';

	let {
		open = $bindable(false),
		shortcuts,
		modifier
	}: {
		open?: boolean;
		shortcuts: readonly { label: string; keys(modifier: ModifierKeyLabel): readonly string[] }[];
		/** 수정자 글자. 하이드레이션 전에는 null 이고, 그동안 표는 열리지 않는다 */
		modifier: ModifierKeyLabel | null;
	} = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="max-h-[85dvh] gap-2 overflow-y-auto shadow-lg ring-border">
		<Dialog.Header>
			<Dialog.Title class="font-semibold">단축키</Dialog.Title>
			<Dialog.Description class="sr-only">이 화면에서 쓰는 단축키입니다.</Dialog.Description>
		</Dialog.Header>
		{#if modifier !== null}
			<!-- 줄 사이를 선으로 가른다. 표의 줄과 같은 높이다 -->
			<dl class="grid divide-y border-y">
				{#each shortcuts as shortcut (shortcut.label)}
					<div class="flex h-row items-center justify-between gap-4" data-testid="shortcut-row">
						<dt class="truncate">{shortcut.label}</dt>
						<dd class="flex shrink-0 items-center gap-1">
							{#each shortcut.keys(modifier) as key (key)}
								<Kbd class="border bg-background text-3xs">{key}</Kbd>
							{/each}
						</dd>
					</div>
				{/each}
			</dl>
		{/if}
	</Dialog.Content>
</Dialog.Root>
