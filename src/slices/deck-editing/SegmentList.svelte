<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { DragDropProvider, DragOverlay, type DragDropEventHandlers } from '@dnd-kit/svelte';
	import Copy from '@lucide/svelte/icons/copy';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { EditorPart, WatchPicture } from './editor.client.ts';
	import {
		destination, drop, duplicateSelection, matchesSearch, readPictures, segmentRows,
		type Lift, type Pictures, type Row
	} from './segment-list.client.ts';
	import SceneBrowser from './SceneBrowser.svelte';
	import SegmentItem from './SegmentItem.svelte';

	let { view, actions, watchPicture }: EditorPart & { watchPicture: WatchPicture } = $props();
	const uid = $props.id();
	let panel: HTMLElement;
	let list: HTMLDivElement;
	let opener = $state<HTMLButtonElement | null>(null);
	let browser = $state<SceneBrowser>();
	let inserting = $state(false);
	let filter = $state('');
	let retry = $state(0);
	let source = $state.raw<Pictures>({ state: 'loading' });
	let lifted = $state.raw<Lift | null>(null);
	let position = $state<number | null>(null);
	let origin: HTMLElement | null = null;
	let keyboard = $state(false);
	let speech = $state('');
	const entries = $derived(segmentRows(view));
	const pictureDeck = $derived(view.deck);
	const shown = $derived(entries.rows.filter((row) => matchesSearch(filter, row.scene, row.title, row.id)));
	const stamp = $derived(JSON.stringify([view.deck.id, view.workspace, view.savedTag, view.generation.id, entries.count, retry]));

	// 고르기·훑기는 같은 판의 촬영 요청을 다시 시작하지 않는다.
	$effect(() => {
		void stamp;
		void pictureDeck;
		const snapshot = untrack(() => view);
		const count = untrack(() => entries.count);
		source = { state: snapshot.savedTag ? 'loading' : 'saving' };
		if (!snapshot.savedTag || !count) return;
		const controller = new AbortController();
		void readPictures(snapshot, count, controller.signal).then((result) => {
			if (!controller.signal.aborted) source = result;
		});
		return () => controller.abort();
	});

	export function openInsert() {
		if (!view.writable) return;
		inserting = true;
		void tick().then(() => browser?.focusSearch());
	}

	function closeInsert() {
		inserting = false;
		void tick().then(() => opener?.focus());
	}

	function button(id: string) {
		return Array.from(list.querySelectorAll<HTMLButtonElement>('[data-segment-id]')).find((item) => item.dataset.segmentId === id);
	}

	export function focusSegment(id: string) {
		if (!shown.some((item) => item.id === id)) filter = '';
		void tick().then(() => {
			const current = actions.current();
			const target = button(id) ?? (current.segment && button(current.segment.id)) ?? opener;
			target?.focus({ preventScroll: true });
			target?.scrollIntoView({ block: 'nearest' });
		});
	}

	// 같은 구간은 키로 유지한다. 바깥 변경으로 초점이 있던 단추가 사라졌을 때만 이웃을 찾는다.
	$effect.pre(() => {
		const next = view.segment;
		void view.revision;
		if (!list) return;
		const previous = document.activeElement;
		if (!previous || !list.contains(previous)) return;
		void tick().then(() => {
			if (!previous.isConnected && document.activeElement === document.body) focusSegment(next?.id ?? '');
		});
	});

	$effect(() => {
		if (!view.writable) inserting = false;
		if (lifted && (!view.writable || lifted.revision !== view.revision)) finish(null);
	});

	// 매체를 확인하느라 밀린 붙여넣기는 고른 것을 두고 구간만 넣는다. 놓을 자리의 차례가 밀리므로 집은 것을 내려놓는다.
	const segmentCount = $derived(view.deck.segments.length);
	$effect(() => {
		void segmentCount;
		untrack(() => finish(null));
	});

	function finish(at: number | null) {
		const start = lifted;
		const restore = origin;
		lifted = null;
		keyboard = false;
		position = null;
		origin = null;
		if (!start) return;
		if (at !== null && drop({ view: actions.current(), actions }, start, at)) {
			if (start.kind === 'insert') inserting = false;
			speech = (at + 1) + '번째 자리에 놓았습니다.';
		} else {
			speech = '이동을 취소했습니다.';
			if (restore?.isConnected) restore.focus();
		}
	}

	const onDragStart: DragDropEventHandlers['onDragStart'] = ({ operation }) => {
		const sourceId = String(operation.source?.id);
		const scene = sourceId.startsWith('scene:');
		if (!view.writable || (!scene && !sourceId.startsWith('segment:'))) return;
		const element = operation.source?.element;
		origin = element instanceof HTMLElement ? element : null;
		lifted = { kind: scene ? 'insert' : 'move', id: sourceId.slice(scene ? 6 : 8), revision: view.revision };
		keyboard = false;
		position = null;
	};
	const onDragMove: DragDropEventHandlers['onDragMove'] = ({ operation, to }) => {
		if (lifted) position = destination(lifted, list, to ?? operation.position.current);
	};
	const onDragEnd: DragDropEventHandlers['onDragEnd'] = ({ operation, canceled }) => {
		if (lifted && !keyboard) finish(canceled ? null : destination(lifted, list, operation.position.current));
	};

	function mark(row: Row) {
		if (!lifted || position === null) return null;
		if (lifted.kind === 'insert') {
			if (row.index === position) return 'before';
			if (row.index + 1 === position && !shown.some((item) => item.index === position)) return 'after';
			return null;
		}
		if (row.index !== position || row.id === lifted.id) return null;
		const id = lifted.id;
		return entries.rows.findIndex((item) => item.id === id) < position ? 'after' : 'before';
	}

	// 키보드는 높이가 다른 행도 한 번에 한 구간씩 옮긴다. 포인터와 같은 놓기·취소 경계를 쓴다.
	function onkey(event: KeyboardEvent, row: Row) {
		if (event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.shiftKey) return;
		if (lifted && !keyboard) return;
		const space = event.key === ' ' || event.code === 'Space';
		const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
		if (!step && !space) return;
		if (!view.writable && (space || event.altKey)) return;
		event.preventDefault();
		event.stopPropagation();
		if (space) {
			if (event.repeat || event.altKey) return;
			if (keyboard) finish(position);
			else {
				lifted = { kind: 'move', id: row.id, revision: view.revision };
				keyboard = true;
				origin = button(row.id) ?? null;
				position = row.index;
				speech = row.title + ' 구간을 집었습니다.';
			}
			return;
		}
		if (event.altKey && !keyboard) {
			drop({ view: actions.current(), actions }, { kind: 'move', id: row.id, revision: view.revision }, row.index + step);
		} else if (keyboard && position !== null) {
			const next = entries.rows[position + step];
			if (next) {
				position = next.index;
				speech = (position + 1) + '번째 자리';
				button(next.id)?.scrollIntoView({ block: 'nearest' });
			}
		} else {
			const next = shown[shown.indexOf(row) + step];
			if (next) actions.select({ segment: next.id, beat: 0 }, true);
		}
	}

	function escape(event: KeyboardEvent) {
		if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
		if (keyboard && event.key === 'Tab') { finish(null); return; }
		if (event.key !== 'Escape' || !(event.target instanceof Node) || !panel.contains(event.target)) return;
		if (lifted) {
			if (!keyboard) return;
			finish(null);
		} else if (inserting) closeInsert();
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<svelte:window onkeydowncapture={escape} ononline={() => { if (source.state === 'failed') retry++; }} />

<DragDropProvider {onDragStart} {onDragMove} {onDragEnd}>
	<section class="outline-panel min-w-0 bg-background" aria-labelledby={uid + '-title'} data-editor-list data-lifted={lifted ? '' : undefined} bind:this={panel}>
		<div class="border-b px-3 py-2.5">
			<div class="mb-2 flex items-center justify-between gap-2">
				<h2 id={uid + '-title'} class="font-semibold">구간</h2>
				<span class="text-2xs tabular-nums text-muted-foreground">{entries.rows.length}구간 · {entries.count}자리</span>
			</div>
			<Input type="search" aria-label="구간 검색" placeholder="구간 검색" bind:value={filter} />
		</div>
		<div>
			{#if inserting}
				<SceneBrowser {view} {actions} bind:this={browser} close={closeInsert} inserted={() => { inserting = false; }} />
			{/if}
		</div>
		<div class="segments min-h-0 overflow-auto" data-list-scroll data-empty={!entries.count || undefined} bind:this={list}>
			<ol aria-label="덱 순서">
				{#each shown as row (row.id)}
					<SegmentItem {view} {actions} {row} pictures={source} {watchPicture} retry={() => retry++}
						instruction={uid + '-keys'} moving={lifted?.kind === 'move' && lifted.id === row.id} placement={mark(row)} {onkey} />
				{:else}
					<li class="p-3 text-muted-foreground" class:bg-accent={position === 0}>
						{entries.count ? '검색에 맞는 구간이 없습니다.' : '아직 구간이 없습니다.'}
					</li>
				{/each}
			</ol>
		</div>
		<div class="flex flex-wrap items-center gap-1 border-t bg-background p-2" role="group" aria-label="구간 편집">
			<Button variant="secondary" bind:ref={opener} disabled={!view.writable} aria-expanded={inserting}
				onclick={() => inserting ? closeInsert() : openInsert()}>장면 넣기</Button>
			<Button variant="ghost" size="icon" aria-label="구간 복제" title="구간 복제" disabled={!view.writable || !view.segment}
				onclick={() => duplicateSelection({ view: actions.current(), actions })}><Copy aria-hidden="true" /></Button>
			<Button variant="ghost" size="icon" aria-label="구간 삭제" title="구간 삭제" disabled={!view.writable || !view.segment}
				onclick={() => view.segment && actions.commit({ kind: 'remove', id: view.segment.id }, undefined, true)}><Trash aria-hidden="true" /></Button>
		</div>
		<p class="sr-only" id={uid + '-keys'}>스페이스로 집고 위아래 방향키로 옮긴 뒤 스페이스로 놓습니다. Esc로 취소합니다.</p>
		<p class="sr-only" role="status">{speech}</p>
	</section>
	<DragOverlay dropAnimation={null}>
		{#snippet children(item)}
			<div class="truncate rounded-md border bg-background p-2 font-medium shadow-md" aria-hidden="true">{item.element?.textContent}</div>
		{/snippet}
	</DragOverlay>
</DragDropProvider>

<style>
	.outline-panel { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; height: 100%; min-height: 0; }
	.segments { overscroll-behavior: contain; }
	@media (max-width: 680px) {
		.outline-panel { height: auto; max-height: 85dvh; }
	}
</style>
