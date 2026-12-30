<!--
	덱의 슬라이드를 여러 줄과 열로 펼쳐 순서를 바꾸는 전체 보기. 편집기의 세 칸을 덮고, 한 장을 열거나 닫으면 편집하던 화면이 그대로 있다.
	고르는 규칙과 옮기는 규칙, 편집 이력은 슬라이드 목록과 같은 것을 쓴다. 놓을 자리는 칸 사이의 선과 아래 줄의 글로 알린다.
-->
<script lang="ts" module>
	/** 닫았다 다시 열어도 이어지는 것. current는 닫을 때의 지금 구간이다 */
	export type GridPlace = { top: number | null; filter: string; current: string | null };
</script>

<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { DragDropManager } from '@dnd-kit/dom';
	import { DragDropProvider, DragOverlay, type DragDropEventHandlers } from '@dnd-kit/svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import X from '@lucide/svelte/icons/x';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { dragPlugins } from './drag.client.ts';
	import { onApple, shortcut } from './editor-clipboard.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import GridTile from './GridTile.svelte';
	import { cellAfter, goToCell } from './scene-choice.client.ts';
	import { chooseAll, gapOver, liftRow, neighbor, pickRow, segmentRows, type MoveLift, type MoveRequest, type Row } from './segment-list.client.ts';
	import { showRow } from './segment-moves.client.ts';
	import { gapStops, isSettled, markGap, nearestMark, placeText, restIndex, stepStop, type Mark } from './segment-order.client.ts';
	import { searchRows } from './segment-search.client.ts';
	import { tileGrid } from './slide-view.client.ts';
	import { touchChoice } from './touch-choice.svelte.ts';

	let { view, actions, stacked, place, move, open, close, notice, dismiss }: EditorPart & {
		stacked: boolean;
		place: GridPlace;
		move(request: MoveRequest): void;
		/** 그 슬라이드의 편집으로 간다 */
		open(id: string): void;
		close(): void;
		/** 무대 위에 보이는 안내. 덮인 동안에는 여기에 보인다 */
		notice: string;
		dismiss(): void;
	} = $props();
	const uid = $props.id();
	let panel: HTMLElement;
	let list: HTMLDivElement;
	let width = $state(0);
	let filter = $state(untrack(() => place.filter));
	let lifted = $state.raw<MoveLift | null>(null);
	let mark = $state.raw<Mark | null>(null);
	let keyboard = $state(false);
	let speech = $state('');
	let origin: HTMLElement | null = null;
	/** 이어서 고를 때 처음 고른 구간 */
	let anchor: string | null = null;
	/** 두 번 누르기의 첫 번째 누름이 선택을 하나로 줄이기 전에 고른 것 */
	let before: readonly string[] = [];
	const fingers = touchChoice();
	$effect(() => { fingers.follow(view); });
	const manager = new DragDropManager({ plugins: dragPlugins });
	onDestroy(() => manager.destroy());

	const deck = $derived(view.deck);
	const generation = $derived(view.generation);
	const entries = $derived(segmentRows({ deck, generation }));
	const searching = $derived(!!filter.trim());
	const fields = $derived(new Map(generation.sceneMetas.scenes.map((meta) => [meta.id, meta.fields])));
	const found = $derived(searchRows(entries.rows, filter, (scene) => fields.get(scene)));
	/** 번호로 찾으면 그 구간이 맨 앞에 온다. 순서를 바꾸는 화면이라 늘 덱의 차례로 놓는다 */
	const cells = $derived(found.toSorted((a, b) => a.row.index - b.row.index));
	const shown = $derived(cells.map(({ row }) => row));
	const current = $derived(view.segment?.id);
	const stop = $derived(shown.some(({ id }) => id === current) ? current : shown[0]?.id);
	const columns = $derived(tileGrid(width).columns);
	const hidden = $derived(view.chosen.filter((id) => !shown.some((row) => row.id === id)).length);
	const gap = $derived(mark && markGap(deck.segments, mark));
	const edges = $derived.by(() => {
		const ids = view.chosen;
		const rest = shown.filter(({ id }) => !ids.includes(id));
		const at = shown.findIndex(({ id }) => ids.includes(id)), last = shown.findLastIndex(({ id }) => ids.includes(id));
		return { first: at < 0 || !rest.some((row) => shown.indexOf(row) < at), last: at < 0 || !rest.some((row) => shown.indexOf(row) > last) };
	});
	const carried = $derived(!lifted ? '' : lifted.ids.length > 1 ? `슬라이드 ${lifted.ids.length}장` : `${entries.rows.findIndex(({ id }) => id === lifted?.id) + 1}번 슬라이드`);
	/** 아래 줄에 보이는 글. 옮기는 동안에는 놓을 자리다 */
	const status = $derived.by(() => {
		if (lifted) return gap === null ? '놓을 자리로 옮기세요.' : placeText(deck.segments, lifted.ids, gap, shown);
		if (view.chosen.length > 1) return `${view.chosen.length}장 선택` + (hidden === view.chosen.length ? ' · 모두 검색에 가려져 있습니다.' : hidden ? ` · ${hidden}장은 검색에 가려져 있고, 옮기면 함께 움직입니다.` : '');
		return searching ? `${shown.length}장 찾음` : `${entries.rows.length}장 · 장면 ${entries.count}개`;
	});
	const touch = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11';

	const button = (id: string) => list.querySelector<HTMLElement>(`[data-segment-id="${CSS.escape(id)}"]`);

	onMount(() => {
		const id = current;
		// 편집하며 다른 슬라이드로 갔는데 앞서 찾던 말에 가려졌으면 검색을 걷는다
		if (id && id !== place.current && !shown.some((row) => row.id === id)) filter = '';
		void tick().then(() => {
			if (place.top !== null) list.scrollTop = place.top;
			const cell = stop && button(stop);
			if (!cell) return panel.querySelector('input')?.focus();
			const row = cell.closest('li');
			if (row && (place.top === null || id !== place.current)) showRow(list, row);
			cell.focus({ preventScroll: true });
		});
	});
	$effect(() => { place.filter = filter; place.current = current ?? null; });

	export function focusSegment(id: string) {
		if (!shown.some((row) => row.id === id)) filter = '';
		void tick().then(() => {
			const cell = button(id);
			cell?.focus({ preventScroll: true });
			const row = cell?.closest('li');
			if (row) showRow(list, row);
		});
	}

	function search(value: string) {
		fingers.end();
		filter = value;
		speech = !value.trim() ? '' : found.length ? `슬라이드 ${found.length}장을 찾았습니다.` : '맞는 슬라이드가 없습니다.';
		void tick().then(() => { list.scrollTop = 0; });
	}
	function searchKey(event: KeyboardEvent) {
		if (event.isComposing || event.keyCode === 229 || !['Enter', 'ArrowDown'].includes(event.key) || !stop) return;
		event.preventDefault();
		goToCell(button(stop) ?? undefined);
	}

	/** 여럿을 고른 채 검색했으면 가려진 것도 고른 채로 두고 아래 줄에 알린다. 하나는 보던 슬라이드일 뿐이라 가려졌으면 뺀다. */
	function choose(row: Row, by: Parameters<typeof pickRow>[4], focus = true) {
		const now = actions.current();
		const next = pickRow(now, by === 'toggle' && now.chosen.length > 1 ? entries.rows : shown, row.id, anchor, by);
		anchor = next.anchor;
		actions.choose(next.ids, next.now === now.segment?.id ? undefined : { segment: next.now, beat: 0 }, focus);
		speech = by === 'one' ? '' : `슬라이드 ${next.ids.length}장을 골랐습니다.`;
	}

	/** 손가락으로 길게 누르거나, 고르는 동안 누른 칸. 하나 남은 칸을 다시 누르면 고르기를 끝낸다. */
	function pickByFinger(row: Row) {
		const now = actions.current();
		if (fingers.ends(now, row.id)) return leaveChoice();
		choose(row, fingers.active(now) ? 'toggle' : 'one', false);
		fingers.chose(actions.current());
		speech = `슬라이드 ${actions.current().chosen.length}장을 골랐습니다.`;
	}
	function leaveChoice() {
		fingers.end();
		actions.choose([]);
		speech = '선택을 해제했습니다.';
	}

	/** 마우스는 한 번 누르면 고르고, 손가락은 목록에서처럼 누르면 그 슬라이드로 간다. */
	function pick(event: MouseEvent, row: Row) {
		const tap = fingers.tap(actions.current(), event);
		if (tap === 'ignore') return;
		if (tap === 'toggle') return pickByFinger(row);
		const toggled = event.metaKey || (event.ctrlKey && !onApple());
		if (toggled || event.shiftKey) choose(row, toggled ? 'toggle' : 'range');
		else if (fingers.touching) enter(row);
		else {
			if (event.detail < 2) before = actions.current().chosen;
			choose(row, 'one');
		}
	}
	function twice(event: MouseEvent, row: Row) {
		if (!fingers.touching && !event.metaKey && !event.ctrlKey && !event.shiftKey) enter(row, before);
	}
	/** 고른 것 가운데 하나를 열면 함께 고른 것은 그대로 둔다. */
	function enter(row: Row, chosen: readonly string[] = actions.current().chosen) {
		const { segment } = actions.current();
		actions.choose(chosen.includes(row.id) ? chosen : [row.id], segment?.id === row.id ? undefined : { segment: row.id, beat: 0 });
		open(row.id);
	}

	$effect(() => {
		if (lifted && (!view.writable || lifted.revision !== view.revision)) finish(null);
	});

	function lift(row: Row) {
		lifted = liftRow(actions.current(), row.id);
		mark = null;
	}
	function finish(at: number | null) {
		const start = lifted;
		const back = origin;
		lifted = mark = origin = null;
		keyboard = false;
		if (!start) return;
		const canceled = () => {
			speech = '이동을 취소했습니다.';
			if (back?.isConnected) back.focus({ preventScroll: true });
		};
		if (at === null) return canceled();
		move({ lift: start, gapOf: () => at, done: (ids) => ids ? placed(ids) : canceled(), back: () => focusSegment(start.id) });
	}
	function placed(ids: readonly string[]) {
		const numbers = actions.current().deck.segments.flatMap(({ id }, index) => ids.includes(id) ? [index + 1] : []);
		speech = numbers.length > 1 ? `슬라이드 ${numbers.length}장을 ${numbers[0]}번부터 놓았습니다.` : `${numbers[0]}번째 자리에 놓았습니다.`;
	}

	/** 집지 않고 고른 것을 한 칸 옮긴다. */
	function shift(start: MoveLift, step: number) {
		const now = actions.current();
		if (now.writable) move({
			lift: start, gapOf: (ids) => gapOver(now, { ...start, ids }, neighbor(now, ids, step, shown)),
			done: (ids) => { if (ids) placed(ids); }, back: () => focusSegment(start.id)
		});
	}
	function shiftChosen(step: number) {
		const now = actions.current();
		if (now.segment) shift(liftRow(now, now.segment.id), step);
	}

	/** 포인터가 가리키는 자리. 격자 밖이거나 집은 칸 위이거나 놓아도 그대로인 자리면 null이다 */
	function pointed({ x, y }: { x: number; y: number }): Mark | null {
		const box = list.getBoundingClientRect();
		if (!lifted || x < box.left || x >= box.right || y < box.top || y >= box.bottom) return null;
		const next = nearestMark(Array.from(list.querySelectorAll('li'), (item, index) => {
			const { left, right, top, bottom } = item.getBoundingClientRect();
			return { id: shown[index]?.id ?? '', left, right, top, bottom };
		}), { x, y });
		const at = next && markGap(deck.segments, next);
		return !next || at === null || lifted.ids.includes(next.id) || isSettled(deck.segments, lifted.ids, at) ? null : next;
	}
	const onDragStart: DragDropEventHandlers['onDragStart'] = ({ operation }) => {
		const id = String(operation.source?.id).replace(/^tile:/, '');
		const row = shown.find((item) => item.id === id);
		if (!view.writable || !row) return;
		lift(row);
		keyboard = false;
		origin = operation.source?.element instanceof HTMLElement ? operation.source.element : null;
		fingers.lift();
	};
	const onDragMove: DragDropEventHandlers['onDragMove'] = ({ operation, to }) => { if (lifted) mark = pointed(to ?? operation.position.current); };
	/** 포인터를 세워 둬도 격자는 저절로 밀린다. 포인터 아래에 온 칸을 다시 찾는다. */
	function rescan() {
		if (lifted && !keyboard) mark = pointed(manager.dragOperation.position.current);
	}
	const onDragEnd: DragDropEventHandlers['onDragEnd'] = ({ operation, canceled }) => {
		if (!lifted || keyboard) return;
		const row = fingers.release(!!canceled) && shown.find(({ id }) => id === lifted?.id);
		if (row) {
			origin = null;
			finish(null);
			return pickByFinger(row);
		}
		mark = canceled ? null : pointed(operation.position.current);
		finish(gap);
	};

	/** 집은 채 방향키로 놓을 자리를 고른다. 처음에는 지금 자리에서 시작한다. */
	function carry(event: KeyboardEvent, start: MoveLift) {
		const stops = gapStops(deck.segments, shown, start.ids);
		const at = (item: Mark) => restIndex(deck.segments, start.ids, markGap(deck.segments, item) ?? 0);
		const home = mark ?? { id: start.id, side: 'before' as const };
		const from = Math.max(0, stops.findLastIndex((item) => at(item) <= at(home)));
		const next = stepStop({ deck: deck.segments, shown, ids: start.ids, stops, columns }, from, event.key);
		if (next === null) return false;
		mark = stops[next] ?? null;
		if (mark) {
			speech = placeText(deck.segments, start.ids, markGap(deck.segments, mark) ?? 0, shown);
			button(mark.id)?.scrollIntoView({ block: 'nearest' });
		}
		return true;
	}

	function onkey(event: KeyboardEvent, row: Row) {
		if (event.isComposing || event.keyCode === 229 || (lifted && !keyboard)) return;
		if (event.metaKey || event.ctrlKey) {
			if (event.code !== 'KeyA' || event.shiftKey || event.altKey || lifted) return;
			event.preventDefault();
			chooseAll(actions, shown.map(({ id }) => id));
			speech = `슬라이드 ${shown.length}장을 골랐습니다.`;
			return;
		}
		const space = event.key === ' ' || event.code === 'Space';
		const taken = () => { event.preventDefault(); event.stopPropagation(); };
		if (lifted) {
			if (space || event.key === 'Enter') {
				taken();
				if (!event.repeat) finish(gap);
			} else if (!event.altKey && !event.shiftKey && carry(event, lifted)) taken();
			return;
		}
		if (event.altKey) {
			const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
			if (!step) return;
			taken();
			shift(liftRow(actions.current(), row.id), step);
		} else if (space) {
			taken();
			if (event.repeat || event.shiftKey || !view.writable) return;
			lift(row);
			keyboard = true;
			origin = button(row.id);
			speech = `${carried}${lifted && view.chosen.length > 1 && view.chosen.includes(row.id) ? '을' : '를'} 집었습니다. 방향키로 놓을 자리를 고르세요.`;
		} else if (event.key === 'Enter') {
			taken();
			if (!event.repeat) enter(row);
		} else {
			const next = cellAfter([...list.querySelectorAll('li')], shown.indexOf(row), event.key);
			if (next === null) return;
			taken();
			if (next === 'search') panel.querySelector('input')?.focus();
			else if (shown[next]) choose(shown[next], event.shiftKey ? 'range' : 'one');
		}
	}

	/** Esc는 집은 것을 놓고, 찾던 말을 지우고, 여럿 고른 것을 푼 다음 전체 보기를 닫는다. */
	function escape(event: KeyboardEvent) {
		if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || !(event.target instanceof Node)) return;
		if (keyboard && event.key === 'Tab') return finish(null);
		if (event.key !== 'Escape' || (lifted && !keyboard)) return;
		if (!panel.contains(event.target) && event.target !== document.body) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat) return;
		if (lifted) finish(null);
		else if (filter) search('');
		else if (view.chosen.length > 1) leaveChoice();
		else close();
	}
</script>

<svelte:window onkeydowncapture={(event) => { fingers.type(event); escape(event); }} onscrollcapture={rescan} onpointermovecapture={fingers.move} onpointerupcapture={fingers.move} />

<DragDropProvider {manager} plugins={dragPlugins} {onDragStart} {onDragMove} {onDragEnd}>
	<section class="grid-panel" aria-labelledby={uid + '-title'} data-slide-grid data-lifted={lifted ? '' : undefined} bind:this={panel} onpointerdowncapture={fingers.press}>
		<div class="flex min-h-bar min-w-0 items-center gap-3 border-b px-3 py-1.5">
			<h2 id={uid + '-title'} class={['shrink-0 font-semibold', stacked && 'max-sm:sr-only']}>전체 보기</h2>
			<SearchField label="전체 보기에서 슬라이드 검색" placeholder="제목, 본문, 노트, 번호" autocomplete="off" onkeydown={searchKey} bind:value={() => filter, search} />
			<Button variant="outline" class="ml-auto shrink-0 {touch}" onclick={close} data-grid-close>전체 보기 닫기</Button>
		</div>
		<div>
			{#if notice}
				<div class="flex items-start gap-2 bg-muted p-2">
					<p role="status" class="min-w-0 grow text-warning [@media(hover:none)]:py-1">{notice}</p>
					<Button aria-label="안내 닫기" variant="ghost" size="icon-sm" class={touch} onclick={dismiss}><X aria-hidden="true" /></Button>
				</div>
			{/if}
		</div>
		<div class="tiles min-h-0 overflow-y-auto" data-list-scroll bind:this={list} onscroll={() => { place.top = list.scrollTop; }}>
			<!-- 칸의 안쪽 여백만큼 밀어 그림의 옆선을 머리줄의 글에 맞춘다. -->
			<ol aria-label="덱 순서" style:grid-template-columns="repeat({columns}, minmax(0, 1fr))" bind:clientWidth={width}>
				{#each cells as { row, excerpt } (row.id)}
					<GridTile {view} {row} {excerpt} instruction={uid + '-keys'} stop={row.id === stop} chosen={view.chosen.includes(row.id)}
						moving={!!lifted?.ids.includes(row.id)} side={mark?.id === row.id ? mark.side : null} {onkey} {pick} open={twice} />
				{/each}
			</ol>
			{#if !cells.length}<p class="p-3 text-muted-foreground">검색에 맞는 슬라이드가 없습니다.</p>{/if}
		</div>
		<div class="foot flex min-h-bar flex-wrap items-center gap-1 border-t px-3 py-1.5" role="group" aria-label="고른 슬라이드 옮기기">
			<p class={['mr-auto min-w-0 tabular-nums', lifted || view.chosen.length > 1 ? 'font-medium' : 'text-muted-foreground']} data-grid-status>{#if lifted}<span class="mr-1.5 font-semibold">{carried}</span>{/if}{status}</p>
			{#if view.chosen.length > 1 && !lifted}<Button variant="ghost" class={touch} onclick={() => { leaveChoice(); if (stop) focusSegment(stop); }}>선택 해제</Button>{/if}
			<!-- design-lint: arrow-only — 고른 슬라이드를 한 자리 앞으로 옮기는 단추. 이름은 aria-label 이 말한다 -->
			<Button variant="ghost" size="icon" class={touch} aria-label="슬라이드 앞으로 이동" title="앞으로 이동 (Alt+←)" disabled={!view.writable || !!lifted || edges.first}
				onclick={() => shiftChosen(-1)}><ArrowLeft aria-hidden="true" /></Button>
			<!-- design-lint: arrow-only — 고른 슬라이드를 한 자리 뒤로 옮기는 단추. 이름은 aria-label 이 말한다 -->
			<Button variant="ghost" size="icon" class={touch} aria-label="슬라이드 뒤로 이동" title="뒤로 이동 (Alt+→)" disabled={!view.writable || !!lifted || edges.last}
				onclick={() => shiftChosen(1)}><ArrowRight aria-hidden="true" /></Button>
		</div>
		<p class="sr-only" id={uid + '-keys'}>방향키로 슬라이드를 오가고 Enter로 엽니다. Shift를 함께 누르면 이어서 고르고, {shortcut('A')}로 모두 고릅니다.{view.writable ? ' 스페이스로 집고 방향키로 놓을 자리를 고른 뒤 스페이스로 놓습니다. Esc로 취소합니다.' : ''}</p>
		<p class="sr-only" role="status">{speech}</p>
	</section>
	<DragOverlay dropAnimation={null}>
		<div class={['w-max max-w-64 rounded-md border bg-background px-2.5 py-1.5 font-medium shadow-md', fingers.still && 'invisible']} aria-hidden="true">{carried}</div>
	</DragOverlay>
</DragDropProvider>

<style>
	.grid-panel { display: grid; grid-template: auto auto minmax(0, 1fr) auto / minmax(0, 1fr); height: 100%; min-height: 0; }
	.tiles { overscroll-behavior: contain; padding: 0.5rem 0.375rem 1rem; }
	ol { --between: 0.5rem; display: grid; gap: 0.625rem var(--between); }
	/* 쌓인 편집기에서 알림이 이 높이만큼 위에 선다(EditorPanels). */
	.foot { anchor-name: --list-foot; }
</style>
