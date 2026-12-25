<script lang="ts">
	import { tick } from 'svelte';
	import { AlertTriangle, CloudOff } from '@lucide/svelte';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { deckDifference, differenceLines } from './deck-difference.wire.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { DeckSaveState } from './save.client.ts';
	import { segmentTitle } from './segment-title.wire.ts';

	let { save, session, offline }: { save: DeckSaveState; session: EditorSession; offline: boolean } = $props();
	/** overwrite가 null이면 다시 읽기를 확인한다. 닫히는 동안 말이 바뀌지 않게 닫아도 남긴다. */
	type Asked = { number: number; overwrite: ReturnType<typeof differenceLines> | null };
	let asked = $state.raw<Asked>({ number: 0, overwrite: null });
	let open = $state(false);
	// 바깥 판을 다시 읽으면 배너와 단추가 새로 그려진다. 창을 닫을 때는 누른 요소가 아니라 지금 있는 단추로 돌아간다.
	let reloader = $state<HTMLButtonElement | null>(null);
	let overwriter = $state<HTMLButtonElement | null>(null);
	const held = $derived(open && asked.number !== save.conflict);
	// 다시 읽는 동안에는 번호가 비어 있다. 판이 그대로면 같은 번호로 돌아오므로 그동안은 누르지만 못하게 하고 말은 바꾸지 않는다.
	const moved = $derived(held && (save.conflict !== null || !!save.error));
	const lost = $derived(asked.overwrite && (asked.overwrite.lines.length > 0 || !!asked.overwrite.settings));

	function restore(event: Event) {
		event.preventDefault();
		void tick().then(() => {
			const opener = asked.overwrite ? overwriter : reloader;
			const element = opener && !opener.disabled ? opener : document.getElementById('editor-save-status');
			element?.focus({ preventScroll: true });
		});
	}

	/** 덮어쓰면 사라지는 구간과 설정 */
	function overwritten(number: number) {
		const sides = session.saving.outside(number);
		if (!sides) return null;
		const { before, after } = sides;
		const scenes = session.actions.current().generation.sceneMetas.scenes;
		return differenceLines(deckDifference(before, after), (id) => {
			const segment = [...after.segments, ...before.segments].find((row) => row.id === id);
			return segment ? segmentTitle(segment, scenes.find((scene) => scene.id === segment.scene)) : id;
		});
	}

	function ask(number: number, overwrite: Asked['overwrite']) {
		asked = { number, overwrite };
		open = true;
	}

	function confirm() {
		if (asked.number === save.conflict) void session.saving[asked.overwrite ? 'overwrite' : 'reload'](asked.number);
		open = false;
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
				<Button bind:ref={reloader} variant="outline" size="sm" disabled={offline} onclick={() => ask(number, null)}>
					다시 읽기
				</Button>
				<Button bind:ref={overwriter} variant="outline" size="sm" disabled={offline || !save.writable}
					onclick={() => { const found = overwritten(number); if (found) ask(number, found); }}>
					덮어쓰기
				</Button>
			</div>
		{:else if !offline}
			<Button variant="outline" size="sm" onclick={() => void session.saving.retry()}>다시 시도</Button>
		{/if}
	</div>
{/if}

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} onCloseAutoFocus={restore}>
		<Dialog.Header>
			<Dialog.Title>{asked.overwrite ? '바깥 판을 덮어쓸까요?' : '바깥 판을 다시 읽을까요?'}</Dialog.Title>
			<Dialog.Description>
				{moved ? '판이 바뀌었습니다. 취소하고 다시 확인해 주세요.'
					: !asked.overwrite ? '바깥 판을 열면 보관 중인 내 편집은 지워집니다.'
					: lost ? '다른 곳에서 저장한 아래 내용이 사라집니다.'
					: '바깥에서 덱의 내용은 바뀌지 않았습니다. 내 편집을 저장합니다.'}
			</Dialog.Description>
		</Dialog.Header>
		{#if asked.overwrite && lost && !moved}
			<div class="grid min-w-0 gap-1 text-sm wrap-anywhere">
				{#if asked.overwrite.lines.length}
					<ul class="grid gap-1">
						{#each asked.overwrite.lines as line, i (i)}<li>{line}</li>{/each}
					</ul>
				{/if}
				{#if asked.overwrite.more}<p class="text-muted-foreground">그 밖에 {asked.overwrite.more}개</p>{/if}
				{#if asked.overwrite.settings}<p>덱 설정: {asked.overwrite.settings}</p>{/if}
			</div>
		{/if}
		<Dialog.Footer>
			<Dialog.Close class={buttonVariants({ variant: 'outline' })}>취소</Dialog.Close>
			<Button variant="destructive" disabled={offline || held || (!!asked.overwrite && !save.writable)} onclick={confirm}>
				{asked.overwrite ? '덮어쓰기' : '바깥 판 열기'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
