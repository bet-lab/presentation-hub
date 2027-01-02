<!-- 고른 구간의 메뉴. ⋯ 단추와 오른쪽 누르기가 함께 연다. -->
<script lang="ts">
	import AtSign from '@lucide/svelte/icons/at-sign';
	import Blend from '@lucide/svelte/icons/blend';
	import Combine from '@lucide/svelte/icons/combine';
	import Copy from '@lucide/svelte/icons/copy';
	import CopyPlus from '@lucide/svelte/icons/copy-plus';
	import FolderInput from '@lucide/svelte/icons/folder-input';
	import FolderOutput from '@lucide/svelte/icons/folder-output';
	import Download from '@lucide/svelte/icons/download';
	import ImageDown from '@lucide/svelte/icons/image-down';
	import LayersMinus from '@lucide/svelte/icons/layers-minus';
	import Scissors from '@lucide/svelte/icons/scissors';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { onApple, shortcut } from './editor-clipboard.client.ts';
	import { copyReference, showClipped } from './editor-tab.svelte.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { DeckJson } from './format.wire.ts';
	import { chosenKind, enterChosen, receivers } from './entrance-choice.client.ts';
	import { removalText, removeSlides, removeUsed, usedVersion } from './removal.svelte.ts';
	import { clipSelection, duplicateSelection } from './segment-list.client.ts';
	import { mergeSelection, mergeText } from './segment-merge.svelte.ts';
	import { segmentReference } from './segment-reference.client.ts';
	import type { SendWay } from './segment-send.client.ts';
	import { consecutive } from './sections.client.ts';
	import RunEditor from './RunEditor.svelte';
	import SkipItems from './SkipItems.svelte';
	import { entrances } from './timeline-controls.client.ts';

	let { view, actions, open = $bindable(), from, at, aimed, restore, send, group, png, exportFile }: EditorPart & {
		/** 메뉴를 연 때의 덱 */
		from: DeckJson | undefined;
		open: boolean; at: { x: number; y: number } | HTMLElement | null; aimed(): boolean; restore(): void; send(way: SendWay): void; group(): void; png(): void; exportFile(): void;
	} = $props();
	/** 메뉴에서 창을 열었으면 초점은 그 창의 것이다. */
	let openedDialog = false;
	const anchor = $derived(!at || at instanceof HTMLElement ? at : {
		getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y })
	});
	const item = '[@media(hover:none)]:min-h-11';
	const merging = $derived(mergeText(view));
	const removal = $derived(removalText(view));
	/** 열린 사이 바깥에서 쓰는 버전이 바뀌어도 보이던 버전을 그대로 보인다. 지금 덱을 따라가면 고르던 것과 다른 버전을 지운다 */
	const shown = $derived(from ? { ...view, deck: from } : view);
	const version = $derived(usedVersion(shown));
	/** 대신 쓸 수 있는 버전. 하나뿐이면 묻지 않고 그것을 쓴다 */
	const usable = $derived(version?.others.filter(({ why }) => why === null) ?? []);
	/** 하위 메뉴를 여는 줄에는 지우는 줄의 색이 따로 없다 */
	const danger = 'text-destructive focus:bg-destructive/10 focus:text-destructive data-open:bg-destructive/10 data-open:text-destructive';
	const part = () => ({ view: actions.current(), actions });
	/** 연 때의 대상이 아니면 명령을 버린다. */
	const onAimed = (command: () => unknown) => () => { if (aimed()) command(); };
	const sendOnAimed = (way: SendWay) => onAimed(() => { openedDialog = true; send(way); });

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
	let editor: ReturnType<typeof RunEditor>;
</script>

{#snippet lines(name: string, more: string[])}
	<span class="grid min-w-0"><span class="truncate">{name}</span>{#each more as line, index (index)}<span class="text-2xs text-muted-foreground">{line}</span>{/each}</span>
{/snippet}

<DropdownMenu.Root bind:open>
	<DropdownMenu.Content class={['w-56 outline-none', view.chosen.length === 1 && '[@media(hover:none)]:[&_[data-slot=dropdown-menu-separator]]:my-0']} align="start" collisionPadding={8} customAnchor={anchor} aria-label="슬라이드 메뉴" data-segment-menu
		onCloseAutoFocus={(event) => { event.preventDefault(); if (openedDialog) openedDialog = false; else restore(); }}>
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
		<DropdownMenu.Item class={item} disabled={!view.writable || !consecutive(view.deck, view.chosen)} onSelect={onAimed(() => { openedDialog = true; group(); })}>
			<FolderInput aria-hidden="true" />구역으로 묶기…
		</DropdownMenu.Item>
		<SkipItems {view} {actions} {aimed} show={run => editor.show(run)} />
		<DropdownMenu.Separator />
		<!-- 보내기와 참조는 저장된 지금 덱의 구간을 가리킨다 -->
		<DropdownMenu.Item class={item} disabled={!!view.peek} onSelect={sendOnAimed('copy')}><FolderInput aria-hidden="true" />다른 덱으로 복사…</DropdownMenu.Item>
		<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={sendOnAimed('move')}>
			<FolderOutput aria-hidden="true" />다른 덱으로 이동…
		</DropdownMenu.Item>
		<DropdownMenu.Item class={item} disabled={!!view.peek} onSelect={onAimed(() => { openedDialog = true; exportFile(); })}>
			<Download aria-hidden="true" />내보내기…
		</DropdownMenu.Item>
		{#if view.chosen.length === 1}
			<DropdownMenu.Item class={item} disabled={!!view.peek} onSelect={onAimed(() => { openedDialog = true; png(); })}>
				<ImageDown aria-hidden="true" />PNG로 저장
			</DropdownMenu.Item>
		{/if}
		<DropdownMenu.Separator />
		<DropdownMenu.Item class={item} disabled={!!view.peek} onSelect={onAimed(() => copyReference(segmentReference(actions.current(), location.origin + location.pathname)))}><AtSign aria-hidden="true" />에이전트용 주소 복사</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<!-- 무엇이 사라지는지를 누르기 전에 적는다. 버전이 있으면 지금 쓰는 버전 하나와 슬라이드 전체를 따로 고른다 -->
		{#if version && usable.length > 1}
			<DropdownMenu.Sub>
				<DropdownMenu.SubTrigger class={[item, danger, 'data-disabled:pointer-events-none data-disabled:opacity-50']} disabled={!view.writable} data-variant="destructive" data-remove-version>
					<LayersMinus aria-hidden="true" />{@render lines('이 버전만 삭제', [version.name])}
				</DropdownMenu.SubTrigger>
				<DropdownMenu.SubContent class="max-h-(--bits-menu-content-available-height) max-w-72 overflow-y-auto" collisionPadding={8} aria-label="대신 쓸 버전" data-instead-menu>
					<DropdownMenu.Group>
						<DropdownMenu.GroupHeading>대신 쓸 버전</DropdownMenu.GroupHeading>
						{#each version.others as { id, name, why, effects } (id)}
							<DropdownMenu.Item class={[item, 'data-disabled:pointer-events-auto']} disabled={!view.writable || why !== null} title={why ?? undefined} onSelect={onAimed(() => removeUsed({ view: shown, actions }, id))}>
								{@render lines(name, effects)}
							</DropdownMenu.Item>
						{/each}
					</DropdownMenu.Group>
				</DropdownMenu.SubContent>
			</DropdownMenu.Sub>
		{:else if version}
			{@const next = usable[0]}
			<DropdownMenu.Item class={[item, 'data-disabled:pointer-events-auto']} variant="destructive" disabled={!view.writable || !next} title={next ? undefined : version.others[0]?.why ?? undefined}
				onSelect={onAimed(() => { if (next) removeUsed({ view: shown, actions }, next.id); })} data-remove-version>
				<LayersMinus aria-hidden="true" />{@render lines('이 버전만 삭제', [version.name, ...next?.effects ?? []])}
			</DropdownMenu.Item>
		{/if}
		<DropdownMenu.Item class={item} variant="destructive" disabled={!view.writable} onSelect={onAimed(() => removeSlides(part()))} data-remove-slides>
			<Trash aria-hidden="true" />
			{@render lines(removal.name, removal.versions ? [removal.versions] : [])}
			<DropdownMenu.Shortcut>{onApple() ? '⌫' : 'Del'}</DropdownMenu.Shortcut>
		</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>
<RunEditor bind:this={editor} {view} {actions} {restore} />
