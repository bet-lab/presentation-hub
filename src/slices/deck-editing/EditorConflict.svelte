<script lang="ts">
	import { tick } from 'svelte';
	import { AlertTriangle, CloudOff } from '@lucide/svelte';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { DeckSaveState } from './save.client.ts';

	let { save, session, offline }: { save: DeckSaveState; session: EditorSession; offline: boolean } = $props();
	let choice = $state<number | null>(null);
	let trigger = $state<HTMLButtonElement | null>(null);

	function restore(event: Event) {
		event.preventDefault();
		void tick().then(() => {
			const element = trigger?.isConnected ? trigger : document.getElementById('editor-save-status');
			element?.focus({ preventScroll: true });
		});
	}

	function reload() {
		if (choice !== null && choice === save.conflict) void session.saving.reload(choice);
		choice = null;
	}
</script>

{#if save.conflict !== null || save.error || save.hold || offline}
	<div class="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md border bg-popover px-2 py-1.5" data-save-banner>
		<div class="flex min-w-0 items-start gap-2" role="status">
			{#if offline}
				<CloudOff class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
			{:else}
				<AlertTriangle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
			{/if}
			<div>
				<strong>{save.conflict !== null ? '바깥에서 바뀜' : offline ? '연결 끊김' : save.hold ? '저장 잠김' : '저장 못 함'}</strong>
				<p class="text-2xs text-muted-foreground">
					{offline ? '다시 연결되면 바깥 변경을 확인합니다.' : save.error ?? save.hold ?? '내 편집을 보존했습니다.'}
				</p>
			</div>
		</div>
		{#if save.conflict !== null}
			{@const number = save.conflict}
			<div class="flex flex-wrap gap-1">
				<Button bind:ref={trigger} variant="outline" size="sm" disabled={offline} onclick={() => choice = number}>
					다시 읽기
				</Button>
				<Button variant="outline" size="sm" disabled={offline || !save.writable}
					onclick={() => { void session.saving.overwrite(number); document.getElementById('editor-save-status')?.focus(); }}>
					덮어쓰기
				</Button>
			</div>
		{:else if !offline}
			<Button variant="outline" size="sm" onclick={() => void session.saving.retry()}>다시 시도</Button>
		{/if}
	</div>
{/if}

<Dialog.Root open={choice !== null} onOpenChange={(open) => { if (!open) choice = null; }}>
	<Dialog.Content showCloseButton={false} onCloseAutoFocus={restore}>
		<Dialog.Header>
			<Dialog.Title>바깥 판을 다시 읽을까요?</Dialog.Title>
			<Dialog.Description>
				{choice !== save.conflict ? '판이 바뀌었습니다. 취소하고 다시 확인해 주세요.' : '바깥 판을 열면 보관 중인 내 편집은 지워집니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Dialog.Close class={buttonVariants({ variant: 'outline' })}>취소</Dialog.Close>
			<Button variant="destructive" disabled={offline || choice === null || choice !== save.conflict} onclick={reload}>바깥 판 열기</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
