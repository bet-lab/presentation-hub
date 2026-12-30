<script lang="ts">
	import { tick } from 'svelte';
	import { AlertTriangle, CircleQuestionMark, CloudOff } from '@lucide/svelte';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import ConflictHelp from './ConflictHelp.svelte';
	import ConflictMerge from './ConflictMerge.svelte';
	import { deckDifference, differenceLines } from './deck-difference.wire.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import { UNKNOWN_WRITE, type DeckSaveState } from './save.client.ts';
	import { segmentTitle } from './segment-title.wire.ts';

	let { save, session, offline }: { save: DeckSaveState; session: EditorSession; offline: boolean } = $props();
	const touch = '[@media(hover:none)]:h-11';
	/** lost는 고르면 사라지는 구간과 설정이다. 닫히는 동안 말이 바뀌지 않게 닫아도 남긴다. */
	type Asked = { number: number; kind: 'reload' | 'overwrite'; lost: ReturnType<typeof differenceLines> };
	let asked = $state.raw<Asked>({ number: 0, kind: 'reload', lost: { lines: [], more: 0, settings: '' } });
	let open = $state(false);
	let helping = $state(false);
	// 바깥 판을 다시 읽으면 배너와 단추가 새로 그려진다. 창을 닫을 때는 누른 요소가 아니라 지금 있는 단추로 돌아간다.
	let reloader = $state<HTMLButtonElement | null>(null);
	let overwriter = $state<HTMLButtonElement | null>(null);
	let merger = $state<HTMLButtonElement | null>(null);
	let helper = $state<HTMLButtonElement | null>(null);
	let merge = $state<ReturnType<typeof ConflictMerge>>();
	const held = $derived(open && asked.number !== save.conflict);
	const unconfirmed = $derived(save.error === UNKNOWN_WRITE);
	// 다시 읽는 동안에는 번호가 비어 있다. 판이 그대로면 같은 번호로 돌아오므로 그동안은 누르지만 못하게 하고 말은 바꾸지 않는다.
	const moved = $derived(held && (save.conflict !== null || (!!save.error && !unconfirmed)));
	const overwriting = $derived(asked.kind === 'overwrite');
	const some = $derived(asked.lost.lines.length > 0 || !!asked.lost.settings);
	// 직전 선택을 복원할 수 없어도 저장 결과를 확인하지 못했다는 안내와 재시도는 바깥 알림에만 둔다.
	const notice = $derived((save.conflict !== null && unconfirmed ? null : save.error) ?? save.hold ?? '내 편집을 보존했습니다.');

	// 다시 읽기나 덮어쓰기를 묻는 사이 앞서 보낸 합치기가 저장되면 더는 버릴 편집이 없다.
	$effect(() => {
		if (save.label === '저장됨') open = false;
	});

	function restore(event: Event, source?: 'merge' | 'help') {
		event.preventDefault();
		void tick().then(() => {
			const opener = source === 'help' ? helper : source === 'merge' ? merger : overwriting ? overwriter : reloader;
			const element = opener?.isConnected && !opener.disabled ? opener : document.getElementById('editor-save-status');
			element?.focus({ preventScroll: true });
		});
	}

	/** 덮어쓰면 바깥에서 한 일이, 다시 읽으면 내가 한 일이 사라진다. 둘 다 같은 판에서 출발했다. */
	function ask(number: number, kind: Asked['kind']) {
		const sides = session.saving.outside(number);
		if (!sides) return;
		const { before } = sides;
		const after = kind === 'overwrite' ? sides.after : sides.mine;
		const scenes = session.actions.current().generation.sceneMetas.scenes;
		const lost = differenceLines(deckDifference(before, after), (id) => {
			const segment = [...after.segments, ...before.segments].find((row) => row.id === id);
			return segment ? segmentTitle(segment, scenes.find((scene) => scene.id === segment.scene)) : id;
		});
		asked = { number, kind, lost };
		open = true;
	}

	function confirm() {
		if (asked.number === save.conflict) void session.saving[asked.kind](asked.number);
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
			<div class={save.conflict !== null ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[max-content_1fr] gap-x-1' : ''}>
				{#if save.conflict !== null}
					<strong>다른 곳에서 바뀜</strong>
					<Button bind:ref={helper} variant="ghost" size="sm"
						class="col-start-2 row-span-2 self-start px-1 pb-1 text-2xs text-muted-foreground [@media(hover:none)]:pb-6 {touch}"
						data-conflict-help aria-haspopup="dialog" onclick={() => helping = true}>
						<CircleQuestionMark class="size-3.5" aria-hidden="true" />도움말
					</Button>
				{:else}
					<strong>{offline ? '연결 끊김' : save.hold ? '저장 잠김' : '저장 못 함'}</strong>
				{/if}
				<p class="text-2xs text-muted-foreground">
					{offline ? '다시 연결되면 다른 곳에서 바뀐 내용을 확인합니다.' : notice}
				</p>
			</div>
		</div>
		{#if save.conflict !== null}
			{const number = $derived(save.conflict)}
			<div class="ml-6 flex flex-wrap gap-1">
				<Button bind:ref={merger} size="sm" class={touch} disabled={offline || !save.writable || save.readOnly}
					onclick={() => merge?.open(number)}>
					변경 사항 합치기
				</Button>
				<Button bind:ref={reloader} variant="outline" size="sm" class={touch} disabled={offline} onclick={() => ask(number, 'reload')}>
					다시 읽기
				</Button>
				<Button bind:ref={overwriter} variant="outline" size="sm" class={touch} disabled={offline || !save.writable}
					onclick={() => ask(number, 'overwrite')}>
					덮어쓰기
				</Button>
			</div>
		{:else if !offline}
			<Button variant="outline" size="sm" class="ml-6 {touch}" onclick={() => void session.saving.retry()}>다시 시도</Button>
		{/if}
	</div>
{/if}

<ConflictHelp bind:open={helping} restore={(event) => restore(event, 'help')} />
<ConflictMerge bind:this={merge} {session} {save} {offline} restore={(event) => restore(event, 'merge')} />

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} onCloseAutoFocus={restore} data-conflict-confirm-dialog data-toast-free>
		<Dialog.Header>
			<Dialog.Title>{overwriting ? '다른 곳에서 저장한 덱을 덮어쓸까요?' : '다른 곳에서 저장한 덱을 열까요?'}</Dialog.Title>
			<Dialog.Description>
				{moved ? '덱이 또 바뀌었습니다. 취소하고 다시 확인해 주세요.'
					: !overwriting ? (some ? '그 덱을 열면 아직 저장하지 않은 아래 편집이 사라집니다.' : '내 편집은 덱의 내용을 바꾸지 않았습니다. 다른 곳에서 저장한 덱을 엽니다.')
					: some ? '다른 곳에서 저장한 아래 내용이 사라집니다.'
					: '다른 곳에서 덱의 내용은 바뀌지 않았습니다. 내 편집을 저장합니다.'}
			</Dialog.Description>
		</Dialog.Header>
		{#if some && !moved}
			<div class="grid min-w-0 gap-1 text-sm wrap-anywhere">
				{#if asked.lost.lines.length}
					<ul class="grid gap-1">
						{#each asked.lost.lines as line, i (i)}<li>{line}</li>{/each}
					</ul>
				{/if}
				{#if asked.lost.more}<p class="text-muted-foreground">그 밖에 {asked.lost.more}개</p>{/if}
				{#if asked.lost.settings}<p>덱 설정: {asked.lost.settings}</p>{/if}
			</div>
		{/if}
		<Dialog.Footer>
			<Dialog.Close class={buttonVariants({ variant: 'outline', class: touch })}>취소</Dialog.Close>
			<Button variant="destructive" class={touch} disabled={offline || held || (overwriting && !save.writable)} onclick={confirm}>
				{overwriting ? '덮어쓰기' : '그 덱 열기'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<style>
	/* 좁은 화면에서 알림이 창의 단추를 가린다. 창을 닫으면 남아 있는 알림과 그 단추를 다시 쓸 수 있다. */
	:global(body:has([data-merge-dialog], [data-conflict-help-dialog], [data-conflict-confirm-dialog]) [data-sonner-toaster]) {
		visibility: hidden;
	}
</style>
