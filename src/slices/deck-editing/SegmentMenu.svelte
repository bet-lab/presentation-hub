<!-- 고른 구간의 메뉴. ⋯ 단추와 오른쪽 누르기가 함께 연다. -->
<script lang="ts">
	import AtSign from '@lucide/svelte/icons/at-sign';
	import Blend from '@lucide/svelte/icons/blend';
	import Combine from '@lucide/svelte/icons/combine';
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
	import { copyReference, showClipped } from './editor-tab.svelte.ts';
	import type { EditorPart } from './editor.client.ts';
	import { chosenKind, enterChosen, receivers } from './entrance-choice.client.ts';
	import { removalText, removeSlides } from './removal.svelte.ts';
	import { clipSelection, duplicateSelection } from './segment-list.client.ts';
	import { mergeSelection, mergeText } from './segment-merge.svelte.ts';
	import { segmentReference } from './segment-reference.client.ts';
	import type { SendWay } from './segment-send.client.ts';
	import { entrances } from './timeline-controls.client.ts';

	let { view, actions, open = $bindable(), at, aimed, restore, send }: EditorPart & {
		open: boolean; at: { x: number; y: number } | HTMLElement | null; aimed(): boolean; restore(): void; send(way: SendWay): void;
	} = $props();
	/** 보내기 창을 열었으면 초점은 그 창의 것이다. */
	let sending = false;
	const anchor = $derived(!at || at instanceof HTMLElement ? at : {
		getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y })
	});
	const item = '[@media(hover:none)]:min-h-11';
	const merging = $derived(mergeText(view));
	const removal = $derived(removalText(view));
	const part = () => ({ view: actions.current(), actions });
	/** 연 때의 대상이 아니면 명령을 버린다. */
	const onAimed = (command: () => unknown) => () => { if (aimed()) command(); };
	const sendOnAimed = (way: SendWay) => onAimed(() => { sending = true; send(way); });

	/** 고른 구간 모두의 전환을 한 번에 바꾼다. */
	function enter(kind: string) {
		const done = enterChosen(part(), kind);
		if (done) showResult(done, { id: 'deck-entrances' });
	}

	/** 다시 할 때도 처음 담으려던 구간만 다룬다. */
	async function take(cut: boolean, from = part()) {
		const result = await clipSelection(from, cut);
		if (typeof result === 'string') showFailure(result, () => void take(cut, from));
		else if (result) showClipped(actions, result);
	}
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Content class="w-56 outline-none" align="start" collisionPadding={8} customAnchor={anchor} aria-label="슬라이드 메뉴" data-segment-menu
		onCloseAutoFocus={(event) => { event.preventDefault(); if (sending) sending = false; else restore(); }}>
		<DropdownMenu.Group>
			{#if view.chosen.length > 1}<DropdownMenu.GroupHeading>슬라이드 {view.chosen.length}장</DropdownMenu.GroupHeading>{/if}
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
		{#if view.chosen.length > 1}
			<DropdownMenu.Separator />
			<DropdownMenu.Item class={[item, 'data-disabled:pointer-events-auto']} disabled={!merging.ready} title={merging.text} onSelect={onAimed(() => mergeSelection(part()))} data-merge-takes>
				<Combine aria-hidden="true" />버전으로 합치기<DropdownMenu.Shortcut>{shortcut('G')}</DropdownMenu.Shortcut>
			</DropdownMenu.Item>
		{/if}
		<DropdownMenu.Separator />
		<DropdownMenu.Sub>
			<DropdownMenu.SubTrigger class={[item, 'data-disabled:pointer-events-none data-disabled:opacity-50']} disabled={!view.writable || !receivers(view, 'fade').length}><Blend aria-hidden="true" />전환 바꾸기</DropdownMenu.SubTrigger>
			<DropdownMenu.SubContent collisionPadding={8} aria-label="전환 바꾸기" data-entrance-menu>
				<DropdownMenu.RadioGroup value={chosenKind(view)}>
					{#each entrances as [kind, name] (kind)}
						<DropdownMenu.RadioItem value={kind} class={item} closeOnSelect disabled={!receivers(view, kind).length} onSelect={onAimed(() => enter(kind))}>{name}</DropdownMenu.RadioItem>
					{/each}
				</DropdownMenu.RadioGroup>
			</DropdownMenu.SubContent>
		</DropdownMenu.Sub>
		<DropdownMenu.Separator />
		<!-- 보내기와 참조는 저장된 지금 덱의 구간을 가리킨다 -->
		<DropdownMenu.Item class={item} disabled={!!view.peek} onSelect={sendOnAimed('copy')}><FolderInput aria-hidden="true" />다른 덱으로 복사…</DropdownMenu.Item>
		<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={sendOnAimed('move')}>
			<FolderOutput aria-hidden="true" />다른 덱으로 이동…
		</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<DropdownMenu.Item class={item} disabled={!!view.peek} onSelect={onAimed(() => copyReference(segmentReference(actions.current(), location.origin + location.pathname)))}><AtSign aria-hidden="true" />에이전트용 주소 복사</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<!-- 버전이 있으면 모두 사라진다는 것을 누르기 전에 적는다 -->
		<DropdownMenu.Item class={item} variant="destructive" disabled={!view.writable} onSelect={onAimed(() => removeSlides(part()))} data-remove-slides>
			<Trash aria-hidden="true" />
			<span class="grid min-w-0">{removal.name}{#if removal.versions}<span class="text-2xs text-muted-foreground">{removal.versions}</span>{/if}</span>
			<DropdownMenu.Shortcut>{onApple() ? '⌫' : 'Del'}</DropdownMenu.Shortcut>
		</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>
