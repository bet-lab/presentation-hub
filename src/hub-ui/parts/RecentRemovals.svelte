<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from './dialog/index.ts';
	import { recentRemovals } from './recent-removals.svelte.ts';

	let open = $state(false);
</script>

{#if recentRemovals.size || open}
	<Dialog.Root bind:open>
		<Dialog.Trigger class="shrink-0 text-xs underline">최근 삭제 {recentRemovals.size}</Dialog.Trigger>
		<Dialog.Content class="max-h-[80dvh] overflow-auto">
			<Dialog.Header>
				<Dialog.Title>최근 삭제</Dialog.Title>
				<Dialog.Description>이 탭에서 삭제한 항목입니다. 새로고침하거나 탭을 닫으면 목록이 사라집니다.</Dialog.Description>
			</Dialog.Header>
			{#each [...recentRemovals] as [key, item] (key)}
				<div class="flex items-center justify-between gap-2">
					<span class="min-w-0 wrap-anywhere">{item.name}</span>
					<Button variant="outline" onclick={() => { open = false; item.restore(); }}>복원</Button>
				</div>
			{/each}
		</Dialog.Content>
	</Dialog.Root>
{/if}
