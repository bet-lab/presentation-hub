<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { DragDropManager } from '@dnd-kit/dom';
	import { DragDropProvider, DragOverlay, type DragDropEventHandlers } from '@dnd-kit/svelte';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import X from '@lucide/svelte/icons/x';
	import Replace from '@lucide/svelte/icons/replace';
	import ReplaceText from './ReplaceText.svelte';
	import Plus from '@lucide/svelte/icons/plus';
	import Copy from '@lucide/svelte/icons/copy';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { dragPlugins } from './drag.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { DeckJson } from './format.wire.ts';
	import { onApple, shortcut } from './editor-clipboard.client.ts';
	import { copyReference } from './editor-tab.svelte.ts';
	import SectionHeader from './SectionHeader.svelte';
	import SectionName from './SectionName.svelte';
	import { membershipAt, sectionBlocks, slideSection, type SectionBlock } from './sections.client.ts';
	import { markGap, moveText, sectionGap, sectionStep, type Mark } from './segment-order.client.ts';
	import { foldedSections, keepSections, readLook } from './list-look.client.ts';
	import {
		chooseAll, sectionDestination, type SectionDrop, destination, drop, dropMark, duplicateSelection, entrance, gapOver, landing, liftRow, neighbor, nextStep, pickRow, segmentRows,
		type Lift, type MadeLift, type MoveLift, type MoveRequest, type Row
	} from './segment-list.client.ts';
	import type { PreviewTargetJson } from './preview.wire.ts';
	import { segmentReference } from './segment-reference.client.ts';
	import { removalText, removeSlides } from './removal.svelte.ts';
	import { holdPlace, placeAfter, rowAfter, showRow, showStage } from './segment-moves.client.ts';
	import { searchRows } from './segment-search.client.ts';
	import { touchChoice } from './touch-choice.svelte.ts';
	import ChosenBar from './ChosenBar.svelte';
	import ListLookToggle from './ListLookToggle.svelte';
	import SceneBrowser from './SceneBrowser.svelte';
	import SegmentItem from './SegmentItem.svelte';
	import { editorPins } from './editor-pins.svelte.ts';
	import { editorExport } from './editor-export.svelte.ts';
	import SlidePng from './SlidePng.svelte';
	import SegmentMenu from './SegmentMenu.svelte';
	import type { SendWay } from './segment-send.client.ts';

	let { view, actions, send, bring, stacked, move, expand, requested }: EditorPart & {
		requested?: string; stacked: boolean; send(way: SendWay): void; bring(opener: HTMLElement): void;
		move(request: MoveRequest): void;
		/** 전체 보기를 연다 */
		expand(): void;
	} = $props();
	const uid = $props.id();
	let panel: HTMLElement;
	let list: HTMLDivElement;
	let opener = $state<HTMLButtonElement | null>(null);
	let browser = $state<SceneBrowser>();
	let inserting = $state(false);
	let filter = $state('');
	let replacing = $state(false);
	let replacePanel = $state<ReturnType<typeof ReplaceText>>();
	let searchInput = $state<HTMLInputElement | null>(null);
	let toggle = $state<HTMLButtonElement | null>(null);
	let expander = $state<HTMLButtonElement | null>(null);
	function toggleReplace() {
		replacing = !replacing;
		if (replacing) {
			inserting = false;
			leaveChoice();
			void tick().then(() => searchInput?.focus());
		} else void tick().then(() => toggle?.focus());
	}
	let lifted = $state.raw<Lift | MadeLift | null>(null);
	let target = $state.raw<SectionDrop | null>(null);
	let stopMark = $state.raw<Mark | null>(null);
	let position = $state<number | null>(null);
	let origin: HTMLElement | null = null;
	let keyboard = $state(false);
	let speech = $state('');
	let look = $state(readLook());
	let menuOpen = $state(false);
	const Exporter = editorExport();
	const { openEvents } = editorPins();
	let exporter = $state<ReturnType<typeof Exporter>>();
	let png = $state<SlidePng>();
	let menuAt = $state.raw<{ x: number; y: number } | HTMLElement | null>(null);
	/** 메뉴를 연 줄과 그때의 덱·고른 구간. 메뉴는 이 대상에만 건다. */
	let menuFrom = $state.raw<{ row: string; chosen: string; deck: DeckJson } | null>(null);
	const removal = $derived(removalText(view)), aimed = () => actions.current().chosen.join() === menuFrom?.chosen;
	// 공급자가 스스로 만든 관리자는 기본 플러그인으로 먼저 한 번 돈다
	const manager = new DragDropManager({ plugins: dragPlugins });
	onDestroy(() => manager.destroy());
	/** 고른 것을 먼저 줄인다. 검색어를 먼저 바꾸면 아래 효과가 첫 글자를 지운다. */
	function search(value: string) {
		fingers.end();
		actions.choose([]);
		filter = value;
		if (replacing || !searching) {
			speech = '';
			return;
		}
		speech = found.length ? `슬라이드 ${found.length}장을 찾았습니다.` : '맞는 슬라이드가 없습니다.';
		void tick().then(() => { list.scrollTop = 0; });
	}
	/** 검색 칸에서 Enter는 첫 결과로, 아래 방향키는 목록으로 간다. 지금 구간이 보이면 그 줄이고 아니면 첫 줄이다. */
	function searchKey(event: KeyboardEvent) {
		if (event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
		const enter = event.key === 'Enter';
		if (!enter && event.key !== 'ArrowDown') return;
		event.preventDefault();
		if (replacing) return replacePanel?.next();
		const first = enter && !searching ? undefined : shown[0];
		const now = shown.find((row) => row.id === view.segment?.id);
		if (!enter && now) focusSegment(now.id);
		else if (first) choose(first, 'one', !enter || !showStage(panel, first.id));
	}
	/** 이어서 고를 때 처음 고른 구간 */
	let anchor: string | null = null;
	const fingers = touchChoice();
	/** 줄을 빼느라 지금 구간이 바뀌는 동안에는 목록을 그 구간으로 옮기지 않는다 */
	let steady = false;
	let release: (() => void) | null = null;
	$effect(() => () => release?.());
	/** 손가락으로 고르고 푸는 동안 목록을 보던 자리에 붙들어 둔다 */
	function keep() {
		release?.();
		release = fingers.touching ? holdPlace(panel) : null;
	}
	/** 합친 것을 알림에서 되돌릴 때는 무대를 보고 있을 수도 있다 */
	function keepSeen() {
		const { top, bottom } = panel.getBoundingClientRect();
		if (Math.max(top, innerHeight - bottom) <= innerHeight / 2) keep();
	}
	$effect(() => { fingers.follow(view); });
	const touch = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11';
	// 재생 위치나 저장 표시만 바뀌면 목록과 검색 결과를 그대로 쓴다.
	const deck = $derived(view.deck);
	const generation = $derived(view.generation);
	const entries = $derived(segmentRows({ deck, generation }));
	const searching = $derived(!!filter.trim());
	const fields = $derived(new Map(generation.sceneMetas.scenes.map((meta) => [meta.id, meta.fields])));
	const found = $derived(searchRows(entries.rows, filter, (scene) => fields.get(scene)));
	const blocks = $derived(sectionBlocks(deck));
	const storageKey = $derived('deck-folded:' + JSON.stringify([view.workspace, deck.id]));
	let folded = $state.raw<string[]>([]);
	let naming = $state<ReturnType<typeof SectionName>>();
	let namedFrom: HTMLElement | null = null;
	$effect(() => { folded = foldedSections(storageKey); });
	const hidden = (id: string) => !searching && folded.includes(blocks.get(id)?.id ?? '');
	const shown = $derived(found.flatMap(({ row }) => hidden(row.id) ? [] : [row]));
	const selectable = $derived(found.map(({ row }) => row));
	const foldedCount = $derived(view.chosen.filter(hidden).length);
	const selectionHint = $derived(foldedCount ? '접힌 구역의 ' + foldedCount + '장 포함' : '');
	const placement = $derived.by(() => {
		if (!deck.sections || !lifted || position === null) return '';
		if (lifted.kind === 'reuse') return slideSection(deck, lifted.slide);
		if (lifted.kind === 'insert') return membershipAt(deck, [], position, target?.side).text;
		const gap = target?.gap ?? gapOver(view, lifted, position);
		return gap === null ? '' : moveText(deck, lifted.ids, gap, searching ? shown : deck.segments, target?.side);
	});

	function unfold(id: string) {
		const block = blocks.get(id);
		if (!block || !folded.includes(block.id)) return;
		folded = folded.filter((item) => item !== block.id);
		keepSections(storageKey, folded);
	}
	function toggleBlock(block: SectionBlock) {
		if (folded.includes(block.id)) return unfold(block.ids[0]);
		folded = [...folded, block.id];
		keepSections(storageKey, folded);
	}
	const members = (block: SectionBlock) => deck.segments.flatMap((row) => row.section === block.id ? [row.id] : []);
	function shiftBlock(block: SectionBlock, step: -1 | 1) {
		const ids = members(block);
		move({
			lift: { kind: 'move', id: block.ids[0], ids, revision: view.revision },
			gapOf: (moving, now) => sectionGap(now.deck, moving, step),
			done: (moved) => { if (moved) speech = block.name + ' 구역을 옮겼습니다.'; },
			back: () => focusSegment(block.ids[0])
		});
	}

	const current = $derived(view.segment?.id);
	const selection = $derived(view.chosen);
	const movable = $derived(current && shown.some((row) => row.id === current) && view.writable && !lifted);
	const edges = $derived.by(() => {
		const ids = new Set(current && !selection.includes(current) ? [current] : selection);
		if (deck.sections) return { up: !stepTo([...ids], -1), down: !stepTo([...ids], 1) };
		return { up: ids.has(shown[0]?.id ?? ''), down: ids.has(shown.at(-1)?.id ?? '') };
	});

	function shiftSelection(step: number) {
		const now = actions.current();
		if (!movable || !now.segment || now.segment.id !== current || now.deck !== deck) return;
		stepLift(now, liftRow(now, now.segment.id), step, (lift) => {
			const index = actions.current().deck.segments.findIndex((row) => row.id === lift.id);
			speech = (index + 1) + '번째 자리로 옮겼습니다.';
			void tick().then(() => button(lift.id)?.scrollIntoView({ block: 'nearest' }));
		});
	}
	function stepTo(ids: readonly string[], step: number) {
		return sectionStep(deck, selectable, ids, step, stopMark, searching ? [] : folded);
	}

	function aim(next: Mark) {
		const gap = markGap(deck.segments, next);
		if (gap === null) return;
		stopMark = next;
		position = gap;
		const block = blocks.get(next.id);
		target = block && hidden(next.id)
			? { gap, side: next.side === 'before' ? 'after' : 'before', header: block.first, edge: next.side }
			: { gap, side: next.side };
		speech = placement + ' 스페이스로 놓습니다.';
		const el = button(next.id) ?? list.querySelector<HTMLElement>('[data-section-first="' + block?.first + '"]');
		el?.scrollIntoView({ block: 'nearest' });
	}

	/** 집지 않고 한 칸 옮긴다. 함께 옮길 구간이 늘면 그 묶음 전체의 바깥 줄을 넘는다 */
	function stepLift(now: typeof view, lift: MoveLift, step: number, moved?: (lift: MoveLift) => void) {
		if (deck.sections) {
			const next = stepTo(lift.ids, step);
			if (!next) return;
			lifted = lift;
			keyboard = true;
			origin = button(lift.id) ?? null;
			origin?.focus({ preventScroll: true });
			aim(next);
			return;
		}
		move({
			lift, gapOf: (ids, then) => gapOver(then, { ...lift, ids }, neighbor(then, ids, step, shown)),
			done: (ids) => { if (ids) moved?.(lift); }, back: () => focusSegment(lift.id)
		});
	}
	/** Tab이 멈추는 줄. 지금 구간이고, 그 구간이 검색에 가려졌으면 첫 줄이다 */
	const stop = $derived(shown.some((row) => row.id === current) ? current : shown[0]?.id);

	/** 고른 것이 목록에 모두 보여야 한다. 검색어를 적으면 하나로 줄이고, 놓은 구간이 검색에 가려지면 검색을 걷는다. */
	$effect(() => {
		if (filter && view.chosen.length > 1 && !view.chosen.every((id) => shown.some((row) => row.id === id))) untrack(() => { filter = ''; });
	});

	function choose(row: Row, by: Parameters<typeof pickRow>[4], focus = true) {
		const now = actions.current();
		unfold(row.id);
		const next = pickRow(now, selectable, row.id, anchor, by);
		anchor = next.anchor;
		// 지금 구간이 그대로면 보던 멈춤점을 둔다
		actions.choose(next.ids, next.now === now.segment?.id ? undefined : { segment: next.now, beat: 0 }, focus);
		// 비우지 않으면 다른 구간에서 같은 단계로 갔을 때 글이 그대로라 읽어 주지 않는다
		speech = by === 'one' ? '' : `슬라이드 ${next.ids.length}장을 골랐습니다.`;
	}

	/** 손가락으로 길게 누르거나, 고르는 동안 누른 줄. 하나 남은 줄을 다시 누르면 고르기를 끝낸다. */
	function mark(row: Row) {
		const now = actions.current();
		if (fingers.ends(now, row.id)) return leaveChoice();
		steady = true;
		keep();
		choose(row, fingers.active(now) ? 'toggle' : 'one', false);
		fingers.chose(actions.current());
		speech = `슬라이드 ${actions.current().chosen.length}장을 골랐습니다.`;
		void tick().then(() => { steady = false; });
	}

	/** 보던 슬라이드 하나만 고른 채로 둔다 */
	function leaveChoice() {
		keep();
		fingers.end();
		actions.choose([]);
		speech = '선택을 해제했습니다.';
	}

	/** 손가락으로 고르는 동안에는 줄의 어디를 눌러도 더하거나 뺀다. 번호와 전환은 그림에 붙어 있어 잘못 누르기 쉽다. */
	function marked(event: MouseEvent, row: Row) {
		const tap = fingers.tap(actions.current(), event);
		if (tap === 'toggle') mark(row);
		return tap !== 'go';
	}

	/** 제목을 누르면 그 구간 하나, 멈춤점을 누르면 고른 것을 둔 채 그 자리로 간다. 맥의 Ctrl 클릭은 오른쪽 누르기다. */
	function pick(event: MouseEvent, row: Row, beat?: number) {
		if (marked(event, row)) return;
		const toggled = event.metaKey || (event.ctrlKey && !onApple());
		if (toggled || event.shiftKey) return choose(row, toggled ? 'toggle' : 'range');
		unfold(row.id);
		anchor = row.id;
		if (beat !== undefined) return visit({ segment: row.id, beat });
		actions.choose([row.id], { segment: row.id, beat: 0 }, !showStage(panel, row.id));
	}

	/** 들어오는 전환의 단추 */
	function enter(event: MouseEvent, row: Row) {
		if (!marked(event, row)) visit({ segment: row.id, t: 0.5 });
	}

	/** 단계나 전환의 단추를 눌러 그 자리로 간다. */
	function visit(target: PreviewTargetJson) {
		unfold(target.segment);
		showStage(panel, target.segment);
		actions.select(target);
	}

	/** 고른 것과 보던 화면은 그대로 둔다. */
	function cite(row: Row) {
		const now = actions.current();
		const chosen = now.chosen.includes(row.id) ? now.chosen : [row.id];
		void copyReference(segmentReference({ ...now, chosen }, location.origin + location.pathname));
	}

	function openMenu(at: { x: number; y: number } | HTMLElement, row: Row) {
		// 손가락으로 길게 누르면 집은 뒤에 오른쪽 누르기가 이어서 온다
		if (lifted) return;
		if (!view.chosen.includes(row.id)) actions.choose([row.id], { segment: row.id, beat: 0 });
		const { chosen, deck } = actions.current();
		menuFrom = { row: row.id, chosen: chosen.join(), deck };
		menuAt = at;
		void tick().then(() => { menuOpen = true; });
	}

	// 바깥에서 지우거나 되돌려 대상이 달라졌으면 메뉴를 닫는다.
	$effect(() => {
		if (menuOpen && view.chosen.join() !== menuFrom?.chosen) menuOpen = false;
	});

	/** 덱과 고른 것이 그대로면 메뉴를 연 줄로, 바뀌었으면 지금 구간으로 초점을 돌린다. */
	function leaveMenu() {
		const now = actions.current();
		const id = now.deck === menuFrom?.deck && aimed() ? menuFrom.row : now.segment?.id;
		if (id) focusSegment(id);
	}

	/** 메뉴에서 연 창을 닫으면 그 메뉴를 연 단추로 돌아간다. 오른쪽 누르기로 열었으면 그 줄이다. */
	export function returnToMenu() {
		if (menuAt instanceof HTMLElement && menuAt.isConnected) menuAt.focus();
		else leaveMenu();
	}

	export function openInsert() {
		if (!view.writable) return;
		replacing = false;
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

	function reveal(id: string) {
		const row = list && button(id)?.closest('[data-segment-index]');
		if (row) showRow(list, row);
	}

	export function focusSegment(id: string) {
		if (replacing && panel.contains(document.activeElement)) return;
		replacing = false;
		unfold(id);
		if (!shown.some((item) => item.id === id)) filter = '';
		void tick().then(() => {
			const current = actions.current();
			const target = button(id) ?? (current.segment && button(current.segment.id)) ?? opener;
			target?.focus({ preventScroll: true });
			// 목록 상자 안에서 줄 전체를 맞춘 뒤 화면을 옮긴다. 거꾸로 하면 맞추며 밀린 만큼 줄이 화면 밖에 남는다.
			if (target?.dataset.segmentId) reveal(target.dataset.segmentId);
			(target?.closest('[data-segment-index]') ?? target)?.scrollIntoView({ block: 'nearest' });
		});
	}

	/** 전체 보기에서 연 구간의 편집으로 온다. 쌓인 편집기에서는 무대부터 보인다. */
	export function arrive(id: string) {
		unfold(id);
		if (!stacked) return focusSegment(id);
		button(id)?.focus({ preventScroll: true });
		panel.closest('[data-deck-editor]')?.scrollIntoView({ block: 'start', behavior: 'instant' });
	}

	/** 전체 보기를 연 단추로 돌아온다. */
	export function returnToExpander() {
		expander?.focus({ preventScroll: true });
	}

	// 덱을 열거나, 다른 구간으로 가거나, 보는 판이나 그림의 크기가 바뀌거나, 검색을 지우면 지금 구간이 보이게 한다.
	// 검색을 시작할 때는 맨 위의 결과부터 보인다.
	const commit = $derived(view.peek?.commit);
	let searched = false;
	// 전체 보기와 찾아 바꾸기에서도 실제로 다른 장으로 갔을 때만 접힘을 푼다.
	let previous: string | undefined;
	$effect(() => {
		const id = current;
		if (id && id !== previous && (previous || id === requested)) untrack(() => unfold(id));
		previous = id;
	});
	$effect(() => {
		void [commit, look];
		const [id, began] = [current, searching && !searched];
		searched = searching;
		if (id && !began && !steady) void tick().then(() => reveal(id));
	});

	// 같은 구간은 키로 유지한다. 바깥 변경으로 초점이 있던 단추가 사라졌을 때만 이웃을 찾는다.
	$effect.pre(() => {
		const next = view.segment;
		void view.revision;
		if (!list || replacing) return;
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
		const spot = target;
		target = stopMark = null;
		lifted = null;
		keyboard = false;
		position = null;
		origin = null;
		if (!start) return;
		if (at !== null && start.kind === 'reuse') void browser?.reuse(start.slide, at).then((index) => { speech = index === null ? '' : `${index + 1}번째 자리에 놓았습니다.`; });
		else if (at !== null && start.kind === 'insert' && drop({ view: actions.current(), actions }, start, at, spot?.side)) {
			inserting = false;
			speech = (at + 1) + '번째 자리에 놓았습니다.';
		} else if (at !== null && start.kind === 'move') {
			const gap = spot?.gap ?? gapOver(actions.current(), start, at);
			move({
				lift: spot ? { ...start, side: spot.side } : start, gapOf: () => gap, back: () => focusSegment(start.id),
				done(ids) {
					if (!ids) return dropped(restore);
					const now = actions.current().deck;
					const index = now.segments.findIndex(row => ids.includes(row.id));
					const name = now.sections?.find(item => item.id === now.segments[index]?.section)?.name;
					speech = (index + 1) + '번째 자리에 놓았습니다.' + (spot ? (name ? ' 「' + name + '」 구역' : ' 구역 없음') : '');
				}
			});
		} else dropped(restore);
	}
	/** 옮기지 않고 내려놓았다 */
	function dropped(restore: HTMLElement | null) {
		speech = '이동을 취소했습니다.';
		if (restore?.isConnected) restore.focus();
	}

	const onDragStart: DragDropEventHandlers['onDragStart'] = ({ operation }) => {
		const [, from, id] = /^(scene|slide|segment):(.+)$/.exec(String(operation.source?.id)) ?? [];
		if (!view.writable || !from || !id) return;
		const element = operation.source?.element;
		origin = element instanceof HTMLElement ? element : null;
		const { revision } = view;
		const slide = from === 'slide' ? browser?.slideAt(id) : undefined;
		lifted = from === 'segment' ? liftRow(view, id) : slide ? { kind: 'reuse', id, slide, revision } : from === 'scene' ? { kind: 'insert', id, revision } : null;
		keyboard = false;
		position = null;
		if (from === 'segment') fingers.lift();
	};
	function point(start: Lift | MadeLift, at: { x: number; y: number }) {
		if (!deck.sections) return destination(start, list, at);
		target = sectionDestination(list, at, deck, start.kind === 'move' ? start.ids : []);
		return target?.gap ?? null;
	}
	const onDragMove: DragDropEventHandlers['onDragMove'] = ({ operation, to }) => {
		if (lifted) position = point(lifted, to ?? operation.position.current);
	};
	/** 포인터를 세워 둬도 목록은 저절로 밀린다. 삽입선이 놓을 자리에 있도록 포인터 아래에 온 줄을 다시 찾는다. */
	function rescan() {
		if (lifted && !keyboard) position = point(lifted, manager.dragOperation.position.current);
	}
	const onDragEnd: DragDropEventHandlers['onDragEnd'] = ({ operation, canceled }) => {
		if (!lifted || keyboard) return;
		const row = fingers.release(!!canceled) && shown.find(({ id }) => id === lifted?.id);
		// 고르기는 누르기와 같다. 끌던 줄로 초점을 돌리면 고른 표시에 초점 테두리가 겹친다
		if (row) origin = null;
		finish(canceled || row ? null : point(lifted, operation.position.current));
		if (row) mark(row);
	};

	/** 끄는 동안 포인터를 따라다니는 이름 */
	const carried = ({ id, ids }: Lift & { kind: 'move' }) =>
		ids.length > 1 ? `슬라이드 ${ids.length}장` : entries.rows.find((row) => row.id === id)?.title;

	/** 좌우는 이 구간의 전환과 단계를 오간다. 초점은 제목에 두고 어디로 갔는지 말로 알린다. */
	function sidestep(row: Row, step: 1 | -1) {
		const entry = entrance(view, row.segment);
		const place = placeAfter(row.segment, actions.current().target, step, entry.visible);
		if (place) actions.select(place);
		if (place && 't' in place) speech = '들어오는 전환, ' + entry.title;
		else if (place && 'beat' in place) speech = `장면 ${place.beat + 1} / ${row.segment.beats.length + 1}`;
		button(row.id)?.focus({ preventScroll: true });
	}

	// 키보드는 높이가 다른 행도 한 번에 한 구간씩 옮긴다. 포인터와 같은 놓기·취소 경계를 쓴다.
	// 단계나 전환 단추에 초점이 있으면 오가는 키만 받는다. 눌러 여는 ⋯ 단추의 키는 그 단추의 것이다.
	function onkey(event: KeyboardEvent, row: Row) {
		if (event.isComposing || event.keyCode === 229) return;
		if (event.metaKey || event.ctrlKey) {
			// 목록에 보이는 것을 모두 고른다. 한글 입력 중에는 같은 키가 'ㅁ'으로 와서 자판의 자리로 본다
			if (event.code !== 'KeyA' || event.shiftKey || event.altKey || lifted) return;
			event.preventDefault();
			chooseAll(actions, selectable.map(({ id }) => id));
			speech = `슬라이드 ${selectable.length}장을 골랐습니다.`;
			return;
		}
		if (lifted && !keyboard) return;
		const at = event.target instanceof Element ? event.target : null;
		const title = !!at?.closest('[data-segment-id]');
		if (!title && (event.altKey || at?.closest('[aria-haspopup]'))) return;
		const space = title && (event.key === ' ' || event.code === 'Space');
		const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
		if (!step && !space && !keyboard && !event.altKey) {
			const side = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
			const heights = Array.from(list.querySelectorAll('[data-segment-index]'), (item) => item.getBoundingClientRect().height);
			const next = side ? null : rowAfter(event.key, shown.indexOf(row), heights, Math.min(list.clientHeight, innerHeight));
			if ((side && event.shiftKey) || (!side && next === null)) return;
			event.preventDefault();
			event.stopPropagation();
			if (side) sidestep(row, side);
			else if (next !== null && shown[next]) choose(shown[next], event.shiftKey ? 'range' : 'one');
			return;
		}
		if ((!step && !space) || (event.shiftKey && (space || event.altKey || keyboard))) return;
		if (!view.writable && (space || event.altKey)) return;
		event.preventDefault();
		event.stopPropagation();
		if (space) {
			if (event.repeat || event.altKey) return;
			if (keyboard) finish(position);
			else {
				const lift = liftRow(view, row.id);
				lifted = lift;
				keyboard = true;
				origin = button(row.id) ?? null;
				position = row.index;
				speech = lift.ids.length > 1 ? `슬라이드 ${lift.ids.length}장을 집었습니다.` : row.title + ' 슬라이드를 집었습니다.';
			}
			return;
		}
		if (event.altKey && !keyboard) {
			const lift = liftRow(view, row.id);
			stepLift(actions.current(), lift, step);
		} else if (keyboard && position !== null && lifted?.kind === 'move') {
			if (deck.sections) {
				const to = stepTo(lifted.ids, step);
				if (to) aim(to);
				return;
			}
			const next = entries.rows[nextStep(view, lifted, position, step, shown) ?? -1];
			if (next) {
				position = next.index;
				speech = placement || ((landing(view, lifted, position) ?? position) + 1) + '번째 자리';
				button(next.id)?.scrollIntoView({ block: 'nearest' });
			}
		} else {
			const next = shown[shown.indexOf(row) + step];
			if (next) choose(next, event.shiftKey ? 'range' : 'one');
		}
	}

	function escape(event: KeyboardEvent) {
		if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
		if (keyboard && event.key === 'Tab') { finish(null); return; }
		if (!(event.target instanceof Node) || !panel.contains(event.target)) return;
		if (replacing && event.key === 'Enter' && event.repeat) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (event.key !== 'Escape') return;
		if (lifted) {
			if (!keyboard) return;
			finish(null);
		} else if (replacing) {
			if (!replacePanel?.cancel()) toggleReplace();
		} else if (inserting) closeInsert();
		else return;
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<svelte:window onkeydowncapture={(event) => { fingers.type(event); escape(event); }} onscrollcapture={rescan} onpointermovecapture={fingers.move} onpointerupcapture={fingers.move} />

<DragDropProvider {manager} plugins={dragPlugins} {onDragStart} {onDragMove} {onDragEnd}>
	<section class={['outline-panel min-w-0 bg-background', { stacked, replacing }]} aria-labelledby={uid + '-title'} data-editor-list data-lifted={lifted ? '' : undefined} bind:this={panel} onpointerdowncapture={fingers.press}>
		<div class={['px-3 pt-2.5', !replacing && 'border-b pb-2.5']}>
			<div class="@container mb-2 flex items-center gap-2">
				<h2 id={uid + '-title'} class="shrink-0 font-semibold">슬라이드 <span class="sr-only">목록</span></h2>
				<span class="ml-auto truncate text-2xs tabular-nums text-muted-foreground" data-list-count>{#if replacing}찾아 바꾸기{:else if searching}{found.length}장 찾음{:else}{entries.rows.length}장<span class={stacked && current ? '@max-[26rem]:hidden' : '@max-[18rem]:hidden'}>{` · 장면 ${entries.count}개`}</span>{/if}</span>
				{#if stacked && current && !replacing}
					<Button variant="outline" size="sm" aria-label="슬라이드로 돌아가기" class="shrink-0 [@media(hover:none)]:min-h-11"
						onclick={() => { if (current) showStage(panel, current); }}>돌아가기</Button>
				{/if}
				<!-- 여는 단추끼리 붙이고, 목록의 모양을 고르는 묶음과는 더 띄운다 -->
				<div class={['flex shrink-0 gap-1 [@media(hover:none)]:gap-0', !replacing && 'mr-2 [@media(hover:none)]:mr-3']}>
					<Button size="icon-sm" variant="ghost" class={touch} bind:ref={toggle} aria-expanded={replacing}
						aria-label={replacing ? '바꾸기 닫기' : '찾아 바꾸기'} title={replacing ? '바꾸기 닫기' : '찾아 바꾸기'} onclick={toggleReplace}>
						{#if replacing}<X aria-hidden="true" />{:else}<Replace aria-hidden="true" />{/if}
					</Button>
					{#if !replacing}
						<Button size="icon-sm" variant="ghost" class={touch} bind:ref={expander} disabled={!entries.count || !!view.peek} aria-label="전체 보기" title="전체 보기" onclick={expand} data-expand>
							<LayoutGrid aria-hidden="true" />
						</Button>
					{/if}
				</div>
				{#if !replacing}<ListLookToggle bind:look />{/if}
			</div>
			<label class="flex items-center gap-1.5 text-xs">
				{#if replacing}<span class="shrink-0">찾을 말</span>{/if}
				<Input bind:ref={searchInput} type="search" aria-label={replacing ? '찾을 말' : '슬라이드 검색'} class={replacing ? touch : ''} placeholder={replacing ? '' : '제목, 본문, 노트, 번호'} autocomplete="off" onkeydown={searchKey} bind:value={() => filter, search} />
			</label>
		</div>
		<div>
			{#if inserting}
				<SceneBrowser {view} {actions} bind:this={browser} close={closeInsert} inserted={() => { inserting = false; }}
					several={() => { inserting = false; if (opener) bring(opener); }} />
			{/if}
		</div>
		<div class="segments min-h-0 overflow-auto" data-list-scroll data-empty={!entries.count || undefined} bind:this={list}>
			{#if replacing}
				<ReplaceText {view} {actions} query={filter} bind:this={replacePanel} />
			{:else}
				<ol aria-label="덱 순서">
					{#each found as { row, excerpt } (row.id)}
						{@const block = blocks.get(row.id)}
						{#if !searching && block && block.first === row.index}
							<SectionHeader placement={target?.header === row.index ? target.edge : undefined} {view} {actions} {block} folded={folded.includes(block.id)} toggle={() => toggleBlock(block)}
								rename={(from) => { namedFrom = from; naming?.open(block.id); }} select={() => { unfold(row.id); chooseAll(actions, members(block)); }} shift={(step) => shiftBlock(block, step)} />
						{/if}
						{#if !searching && !block && row.index > 0 && blocks.has(deck.segments[row.index - 1].id)}
							<li data-section-first={row.index} class="relative bg-muted px-3 py-2 font-medium text-muted-foreground">구역 없음
								{#if target?.header === row.index}<span class={['absolute inset-x-0 h-[3px] bg-selected', target.edge === 'before' ? 'top-0' : 'bottom-0']}></span>{/if}
							</li>
						{/if}
						{#if !hidden(row.id)}
							<SegmentItem {view} {row} {excerpt} small={look === 'small'} instruction={uid + '-keys'} moving={lifted?.kind === 'move' && lifted.ids.includes(row.id)}
								stop={row.id === stop} placement={target ? target.header === undefined && row.index === target.gap - (target.side === 'after' ? 1 : 0) ? target.side : null
									: lifted && dropMark(lifted, position, row, shown, entries.rows)} {onkey} chosen={view.chosen.includes(row.id)} {pick} {enter} {cite} menu={openMenu}
								menuOpen={menuOpen && menuFrom?.row === row.id} />
						{/if}
					{:else}
						<li class="p-3 text-muted-foreground" class:bg-accent={position === 0}>
							{entries.count ? '검색에 맞는 슬라이드가 없습니다.' : '아직 슬라이드가 없습니다.'}
						</li>
					{/each}
				</ol>
			{/if}
		</div>
		<div class="foot" hidden={replacing}>
			{#if selectionHint && !fingers.active(view)}<p role="status" class="px-3 py-1 text-xs font-medium">{selection.length}장 선택 · {selectionHint}</p>{/if}
			{#if placement}
				<div class="flex items-center gap-1 border-t bg-muted px-3 py-1.5">
					<p class="min-w-0 grow text-xs wrap-anywhere" data-section-placement>{placement}</p>
					{#if keyboard}
						<Button class={touch} variant="ghost" onclick={() => finish(null)}>취소</Button>
						<Button class={touch} onclick={() => finish(position)}>놓기</Button>
					{/if}
				</div>
			{/if}
			{#if fingers.active(view)}<ChosenBar {view} {actions} class={touch} hint={selectionHint} keep={keepSeen} clear={() => { leaveChoice(); focusSegment(current ?? ''); }} />{/if}
			<div class="flex flex-wrap items-center gap-1 border-t bg-background p-2" role="group" aria-label="슬라이드 목록 편집">
				<Button variant="secondary" class={touch} bind:ref={opener} disabled={!view.writable} aria-expanded={inserting}
					onclick={() => inserting ? closeInsert() : openInsert()}><Plus aria-hidden="true" />슬라이드 추가</Button>
				<Button variant="ghost" size="icon" class={touch} aria-label="슬라이드 복제" title="슬라이드 복제" disabled={!view.writable || !view.segment}
					onclick={() => duplicateSelection({ view: actions.current(), actions })}><Copy aria-hidden="true" /></Button>
				<Button variant="ghost" size="icon" class={touch} aria-label="슬라이드 위로 이동" title="위로 이동 (Alt+↑)" disabled={!movable || edges.up}
					onclick={() => shiftSelection(-1)}><ArrowUp aria-hidden="true" /></Button>
				<Button variant="ghost" size="icon" class={touch} aria-label="슬라이드 아래로 이동" title="아래로 이동 (Alt+↓)" disabled={!movable || edges.down}
					onclick={() => shiftSelection(1)}><ArrowDown aria-hidden="true" /></Button>
				<Button variant="ghost" size="icon" class={touch} aria-label={removal.name} title={[removal.name, removal.versions].filter(Boolean).join(' · ')} disabled={!view.writable || !view.segment}
					onclick={() => removeSlides({ view: actions.current(), actions })}><Trash aria-hidden="true" /></Button>
			</div>
		</div>
		<p hidden={replacing} class="sr-only" id={uid + '-keys'}>위아래 방향키로 슬라이드를, 좌우 방향키로 장면을 오갑니다. 첫 장면에서 왼쪽 방향키를 누르면 들어오는 전환을 봅니다. Home과 End는 처음과 끝, PageUp과 PageDown은 한 페이지만큼 옮깁니다. Shift를 함께 누르면 이어서 고르고, {shortcut('A')}로 모두 고릅니다.{view.writable ? ' 스페이스로 집고 위아래 방향키로 옮긴 뒤 스페이스로 놓습니다. Esc로 취소합니다.' : ''}</p>
		<p class="sr-only" role="status">{speech}</p>
		<SegmentMenu {view} {actions} bind:open={menuOpen} from={menuFrom?.deck} at={menuAt} {aimed} restore={leaveMenu} {send} png={() => png?.show()}
			exportFile={() => exporter?.show(view.deck.id, view.chosen)} group={() => naming?.open()} />
		<Exporter bind:this={exporter} {openEvents} workspace={view.workspace} restore={returnToMenu} />
		<SectionName {view} {actions} bind:this={naming} back={() => {
			if (namedFrom?.isConnected) namedFrom.focus();
			else if (current) focusSegment(current);
			namedFrom = null;
		}} />
		<SlidePng bind:this={png} {view} {actions} restore={returnToMenu} />
	</section>
	<DragOverlay dropAnimation={null}>
		{#snippet children(item)}
			<div class={['truncate rounded-md border bg-background p-2 font-medium shadow-md', fingers.still && 'invisible']} aria-hidden="true">
				{lifted?.kind === 'move' ? carried(lifted) : item.element?.textContent}
			</div>
		{/snippet}
	</DragOverlay>
</DragDropProvider>

<style>
	/* 이름이 긴 장면이 목록을 넓히지 않게 열의 폭을 상자에 묶는다. */
	.outline-panel { display: grid; grid-template: auto auto minmax(0, 1fr) auto / minmax(0, 1fr); height: 100%; min-height: 0; }
	/* 쌓인 편집기에서 알림이 이 높이만큼 위에 선다(EditorPanels). */
	.foot { anchor-name: --list-foot; }
	.segments { overscroll-behavior: contain; }
	.stacked.replacing { height: max(18rem, 100dvh - var(--above)); }
	.stacked .segments { container: slide-list / inline-size; }
	/* 머리줄이 여러 줄이어도 목록의 검색과 아래 단추가 한 화면에 함께 남는다. */
	.stacked {
		--above: calc(var(--spacing-bar) + var(--editor-bar));
		height: auto;
		max-height: max(18rem, 100dvh - var(--above));
		scroll-margin-top: var(--above);
	}
</style>
