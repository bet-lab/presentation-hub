<!-- 고른 구간의 메뉴. ⋯ 단추와 오른쪽 누르기가 함께 연다. -->
<script lang="ts">
	import { flushSync } from 'svelte';
	import ClipboardCopy from '@lucide/svelte/icons/clipboard-copy';
	import Copy from '@lucide/svelte/icons/copy';
	import CopyPlus from '@lucide/svelte/icons/copy-plus';
	import FolderInput from '@lucide/svelte/icons/folder-input';
	import FolderOutput from '@lucide/svelte/icons/folder-output';
	import Scissors from '@lucide/svelte/icons/scissors';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { onApple, shortcut } from './editor-clipboard.client.ts';
	import { showClipped } from './editor-tab.svelte.ts';
	import type { EditorPart } from './editor.client.ts';
	import { clipSelection, duplicateSelection, removeSelection } from './segment-list.client.ts';
	import { segmentReference } from './segment-reference.client.ts';
	import type { SendWay } from './segment-send.client.ts';

	let { view, actions, open = $bindable(), at, aimed, restore, send }: EditorPart & {
		open: boolean; at: { x: number; y: number } | HTMLElement | null; aimed(): boolean; restore(): void; send(way: SendWay): void;
	} = $props();
	/** 보내기 창을 열었으면 초점은 그 창의 것이다. */
	let sending = false;
	const anchor = $derived(!at || at instanceof HTMLElement ? at : {
		getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y })
	});
	const item = '[@media(hover:none)]:min-h-11';
	const part = () => ({ view: actions.current(), actions });
	/** 연 때의 대상이 아니면 명령을 버린다. */
	const onAimed = (command: () => unknown) => () => { if (aimed()) command(); };
	const sendOnAimed = (way: SendWay) => onAimed(() => { sending = true; send(way); });

	/** 다시 할 때도 처음 담으려던 구간만 다룬다. */
	async function take(cut: boolean, from = part()) {
		// 쓰기가 메뉴보다 먼저 끝나면 아직 열린 메뉴를 새로 시작한 다른 일로 읽어 지운 자리의 이웃으로 가지 않는다.
		open = false;
		flushSync();
		const result = await clipSelection(from, cut);
		if (typeof result === 'string') showFailure(result, () => void take(cut, from));
		else if (result) showClipped(actions, result);
	}

	async function refer(text = segmentReference(actions.current(), location.origin + location.pathname)) {
		try {
			await navigator.clipboard.writeText(text);
			showResult('참조를 복사했습니다. 에이전트 대화에 붙여넣으세요.', { id: 'deck-clip' });
		} catch {
			showFailure('참조를 클립보드에 담지 못했습니다.', () => void refer(text));
		}
	}
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Content class="w-56 outline-none" align="start" collisionPadding={8} customAnchor={anchor} aria-label="구간 메뉴" data-segment-menu
		onCloseAutoFocus={(event) => { event.preventDefault(); if (sending) sending = false; else restore(); }}>
		<DropdownMenu.Group>
			{#if view.chosen.length > 1}<DropdownMenu.GroupHeading>구간 {view.chosen.length}개</DropdownMenu.GroupHeading>{/if}
			<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={onAimed(() => duplicateSelection(part()))}>
				<CopyPlus aria-hidden="true" />복제<DropdownMenu.Shortcut>{shortcut('D')}</DropdownMenu.Shortcut>
			</DropdownMenu.Item>
			<DropdownMenu.Item class={item} onSelect={onAimed(() => take(false))}>
				<Copy aria-hidden="true" />복사<DropdownMenu.Shortcut>{shortcut('C')}</DropdownMenu.Shortcut>
			</DropdownMenu.Item>
			<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={onAimed(() => take(true))}>
				<Scissors aria-hidden="true" />잘라내기<DropdownMenu.Shortcut>{shortcut('X')}</DropdownMenu.Shortcut>
			</DropdownMenu.Item>
		</DropdownMenu.Group>
		<DropdownMenu.Separator />
		<DropdownMenu.Item class={item} onSelect={sendOnAimed('copy')}><FolderInput aria-hidden="true" />다른 덱으로 복사…</DropdownMenu.Item>
		<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={sendOnAimed('move')}>
			<FolderOutput aria-hidden="true" />다른 덱으로 이동…
		</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<DropdownMenu.Item class={item} onSelect={onAimed(() => refer())}><ClipboardCopy aria-hidden="true" />에이전트용 참조 복사</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<DropdownMenu.Item class={item} variant="destructive" disabled={!view.writable} onSelect={onAimed(() => removeSelection(part()))}>
			<Trash aria-hidden="true" />삭제<DropdownMenu.Shortcut>{onApple() ? '⌫' : 'Del'}</DropdownMenu.Shortcut>
		</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>
