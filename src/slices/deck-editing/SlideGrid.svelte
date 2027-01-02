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
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import X from '@lucide/svelte/icons/x';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { dragPlugins } from './drag.client.ts';
	import { onApple, shortcut } from './editor-clipboard.client.ts';
	import type { EditorPart, EditorView } from './editor.client.ts';
	import GridTile from './GridTile.svelte';
	import { cellAfter, goToCell } from './scene-choice.client.ts';
	import { chooseAll, liftRow, neighbor, pickRow, segmentRows, writing, type MoveLift, type MoveRequest, type Row } from './segment-list.client.ts';
	import { showRow } from './segment-moves.client.ts';
	import { gapStops, sectionStanding, sectionStep, isSettled, markGap, nearestMark, moveText, restIndex, stepStop, type Mark } from './segment-order.client.ts';
	import { searchRows } from './segment-search.client.ts';
	import SectionName from './SectionName.svelte';
	import { consecutive, membershipAt } from './sections.client.ts';
	import RunEditor from './RunEditor.svelte';
	import SkipItems from './SkipItems.svelte';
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
	let placer = $state<HTMLElement | null>(null);
	let width = $state(0);
	let filter = $state(untrack(() => place.filter));
	let lifted = $state.raw<MoveLift | null>(null);
	let mark = $state.raw<Mark | null>(null);
	let keyboard = $state(false);
	/** 처음 열어 보기만 했을 때는 아래 줄 그대로다. 직접 고르면 한 장도 메뉴를 연다. */
	let picked = $state(false);
	let menu = $state(false);
	let menuIds = $state.raw<string[]>([]);
	const aimed = () => {
		const { chosen } = actions.current();
		return !hidden && chosen.length === menuIds.length && chosen.every((id, index) => id === menuIds[index]);
	};
	let speech = $state('');
	let naming = $state<ReturnType<typeof SectionName>>();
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
	/** 앞뒤 단추를 누르면 갈 자리가 있는지. 집은 채면 놓을 자리가, 아니면 고른 것이 움직인다 */
	const steps = $derived.by(() => {
		if (lifted) {
			const { stops, from } = standing(lifted, mark);
			return { back: keyboard && from > 0, on: keyboard && from < stops.length - 1 };
		}
		const ids = current ? liftRow(view, current).ids : [];
		return { back: !!beside(view, ids, -1), on: !!beside(view, ids, 1) };
	});
	const carried = $derived(!lifted ? '' : lifted.ids.length > 1 ? `슬라이드 ${lifted.ids.length}장` : `${entries.rows.findIndex(({ id }) => id === lifted?.id) + 1}번 슬라이드`);
	const carriedObject = $derived(carried + (carried.endsWith('장') ? '을' : '를'));
	/** 아래 줄에 보이는 글. 옮기는 동안에는 놓을 자리다 */
	const status = $derived.by(() => {
		if (lifted) return gap === null ? '놓을 자리로 옮기세요.' : moveText(deck, lifted.ids, gap, shown, mark?.side);
		if (view.chosen.length > 1) return `${view.chosen.length}장 선택` + (hidden === view.chosen.length ? ' · 모두 검색에 가려져 있습니다.' : hidden ? ` · ${hidden}장은 검색에 가려져 있고, 옮기면 함께 움직입니다.` : '');
		return searching ? `${shown.length}장 찾음` : `${entries.rows.length}장 · 장면 ${entries.count}개`;
	});
	const touch = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11';

	const button = (id: string) => list.querySelector<HTMLElement>(`[data-segment-id="${CSS.escape(id)}"]`);
	function show(cell: Element | null) {
		const row = cell?.closest('li');
		if (row) showRow(list, row);
	}

	onMount(() => {
		const id = current;
		// 편집하며 다른 슬라이드로 갔는데 앞서 찾던 말에 가려졌으면 검색을 걷는다
		if (id && id !== place.current && !shown.some((row) => row.id === id)) filter = '';
		void tick().then(() => {
			if (place.top !== null) list.scrollTop = place.top;
			const cell = stop && button(stop);
			if (!cell) return panel.querySelector('input')?.focus();
			show(cell);
			cell.focus({ preventScroll: true });
		});
	});
	$effect(() => { place.filter = filter; place.current = current ?? null; });
	// 폭이 바뀌면 줄이 다시 나뉜다. 초점이 있거나 놓을 자리인 칸을 따라간다.
	$effect(() => {
		if (width) void tick().then(() => {
			const at = document.activeElement;
			if (panel?.isConnected && (!lifted || keyboard)) show(mark ? button(mark.id) : list.contains(at) ? at : null);
		});
	});

	export function focusSegment(id: string) {
		if (!shown.some((row) => row.id === id)) filter = '';
		void tick().then(() => {
			const cell = button(id);
			cell?.focus({ preventScroll: true });
			show(cell);
		});
	}

	function search(value: string) {
		fingers.end();
		release();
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
		picked = true;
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
		picked = false;
		fingers.end();
		actions.choose([]);
		speech = '선택을 해제했습니다.';
	}

	/** 마우스는 한 번 누르면 고르고, 손가락은 목록에서처럼 누르면 그 슬라이드로 간다. */
	function pick(event: MouseEvent, row: Row) {
		const tap = fingers.tap(actions.current(), event);
		if (tap === 'ignore') return;
		release();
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
	function release() {
		lifted = mark = origin = null;
		keyboard = false;
	}
	function finish(at: number | null) {
		const start = lifted && mark && deck.sections ? { ...lifted, side: mark.side } : lifted;
		const back = origin;
		release();
		if (!start) return;
		const canceled = () => {
			speech = '이동을 취소했습니다.';
			const cell = back?.isConnected ? back : stop && button(stop);
			if (cell) cell.focus({ preventScroll: true });
		};
		if (at === null) return canceled();
		move({ lift: start, gapOf: () => at, done: (ids) => ids ? placed(ids) : canceled(), back: () => focusSegment(start.id) });
	}
	function placed(ids: readonly string[]) {
		const now = actions.current().deck;
		const numbers = now.segments.flatMap(({ id }, index) => ids.includes(id) ? [index + 1] : []);
		speech = numbers.length > 1 ? `슬라이드 ${numbers.length}장을 ${numbers[0]}번부터 놓았습니다.` : `${numbers[0]}번째 자리에 놓았습니다.`;
		const name = now.sections?.find(item => item.id === now.segments[numbers[0] - 1]?.section)?.name;
		if (now.sections) speech += name ? ' 「' + name + '」 구역' : ' 구역 없음';
	}

	/** 보이는 이웃을 하나 넘은 자리. 옮길 것이 모두 가려졌거나 그쪽에 보이는 칸이 없으면 null이다 */
	function beside(now: EditorView, ids: readonly string[], step: number): Mark | null {
		if (now.deck.sections) return sectionStep(now.deck, shown, ids, step, null);
		const id = now.deck.segments[neighbor(now, ids, step, shown)]?.id;
		return id && shown.some((row) => ids.includes(row.id)) ? { id, side: step < 0 ? 'before' : 'after' } : null;
	}
	/** 고른 것을 한 칸 옮긴다. 검색 중에는 가려진 장을 건너뛰어 어디로 갈지 보이지 않으므로, 집은 채 놓을 자리만 보이고 놓을 때 옮긴다. */
	function shift(start: MoveLift, step: number, hint: string) {
		const now = actions.current();
		const next = beside(now, start.ids, step);
		if (!now.writable || !next) return;
		if (searching || deck.sections) {
			lifted = start;
			keyboard = true;
			origin = button(start.id);
			return aim(start, next, hint);
		}
		move({
			lift: start,
			gapOf(ids, then) {
				const at = beside(then, ids, step);
				return at && markGap(then.deck.segments, at);
			},
			done: (ids) => { if (ids) placed(ids); }, back: () => focusSegment(start.id)
		});
	}
	function shiftChosen(step: number) {
		const now = actions.current();
		const first = !lifted;
		if (lifted) carry(step < 0 ? 'ArrowLeft' : 'ArrowRight', lifted, BY_BUTTON);
		else if (now.segment) shift(liftRow(now, now.segment.id), step, BY_BUTTON);
		// 자리를 처음 보이면 Enter로 바로 놓을 수 있게 하고, 끝에 닿아 꺼진 단추에서도 초점을 받는다
		void tick().then(() => { if (lifted && (first || !(step < 0 ? steps.back : steps.on))) placer?.focus(); });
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
		if (!next || at === null || lifted.ids.includes(next.id)) return null;
		if (!isSettled(deck.segments, lifted.ids, at)) return next;
		if (!deck.sections) return null;
		const target = membershipAt(deck, lifted.ids, restIndex(deck.segments, lifted.ids, at), next.side);
		return target.keep || target.section === deck.segments.find(row => row.id === lifted?.id)?.section ? null : next;
	}
	const onDragStart: DragDropEventHandlers['onDragStart'] = ({ operation }) => {
		const id = String(operation.source?.id).replace(/^tile:/, '');
		const row = shown.find((item) => item.id === id);
		if (!view.writable || !row) return;
		lift(row);
		keyboard = false;
		origin = operation.source?.element instanceof HTMLElement ? operation.source.element : null;
		const [held, box] = [operation.position.initial, origin?.getBoundingClientRect()];
		grip = { x: held.x - (box?.left ?? held.x), y: held.y - (box?.top ?? held.y) };
		fingers.lift();
		point(held);
	};
	/** 끄는 동안 함께 다니는 이름표. grip은 집은 칸 안에서 포인터가 있던 자리고, 라이브러리가 그 칸만 한 상자를 포인터를 따라 옮긴다 */
	let grip = { x: 0, y: 0 };
	let tag = $state<HTMLElement>();
	let tagAt = $state.raw({ x: 0, y: 0 });
	/** 놓을 자리를 다시 찾고, 이름표를 그 자리의 선을 가리지 않는 쪽에 둔다. */
	function point(at: { x: number; y: number }) {
		mark = pointed(at);
		const [away, edge, wide] = [12, 4, tag?.offsetWidth ?? 0];
		const box = mark && button(mark.id)?.closest('li')?.getBoundingClientRect();
		const line = box ? mark?.side === 'before' ? box.left : box.right : -Infinity;
		const right = at.x > line && at.x + away + wide + edge <= window.innerWidth;
		const left = right ? at.x + away : (box ? Math.min(at.x, line) : at.x) - away - wide;
		tagAt = { x: Math.max(edge, left) - at.x + grip.x, y: grip.y - away };
	}
	const onDragMove: DragDropEventHandlers['onDragMove'] = ({ operation, to }) => { if (lifted) point(to ?? operation.position.current); };
	/** 포인터를 세워 둬도 격자는 저절로 밀린다. 포인터 아래에 온 칸을 다시 찾는다. */
	function rescan() {
		if (lifted && !keyboard) point(manager.dragOperation.position.current);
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

	/** 집은 채 설 수 있는 자리들과 지금 선 자리의 번호. 처음에는 집은 자리다 */
	function standing(start: MoveLift, now: Mark | null) {
		if (deck.sections) return sectionStanding(deck, shown, start.ids, now, []);
		const stops = gapStops(deck.segments, shown, start.ids);
		const at = (item: Mark) => restIndex(deck.segments, start.ids, markGap(deck.segments, item) ?? 0);
		const home = now ?? { id: start.id, side: 'before' as const };
		return { stops, from: Math.max(0, stops.findLastIndex((item) => at(item) <= at(home))) };
	}
	const [BY_KEY, BY_BUTTON] = ['Enter로 놓습니다.', '놓기 단추를 누르면 옮깁니다.'];
	function aim(start: MoveLift, next: Mark, hint: string) {
		mark = next;
		speech = moveText(deck, start.ids, markGap(deck.segments, next) ?? 0, shown, next.side) + ' ' + hint;
		button(next.id)?.scrollIntoView({ block: 'nearest' });
	}
	/** 집은 채 방향키로 놓을 자리를 고른다. */
	function carry(key: string, start: MoveLift, hint = BY_KEY) {
		const { stops, from } = standing(start, mark);
		const next = deck.sections && (key === 'ArrowLeft' || key === 'ArrowRight')
			? key === 'ArrowLeft' ? Math.ceil(from) - 1 : Math.floor(from) + 1
			: stepStop({ deck: deck.segments, shown, ids: start.ids, stops, columns }, Math.max(0, Math.floor(from)), key);
		if (next === null) return false;
		const to = stops[next];
		if (to) aim(start, to, hint);
		return true;
	}

	function onkey(event: KeyboardEvent, row: Row) {
		if (event.isComposing || event.keyCode === 229 || (lifted && !keyboard)) return;
		const taken = () => { event.preventDefault(); event.stopPropagation(); };
		if (event.metaKey || event.ctrlKey) {
			if (event.key.startsWith('Arrow') && !event.shiftKey && !event.altKey && !lifted) {
				// 고른 것을 두고 초점만 간다. 떨어진 칸을 Shift+스페이스로 더 고른다
				taken();
				const next = cellAfter([...list.querySelectorAll('li')], shown.indexOf(row), event.key);
				if (typeof next === 'number') button(shown[next]?.id ?? '')?.focus();
				return;
			}
			if (event.code !== 'KeyA' || event.shiftKey || event.altKey || lifted) return;
			event.preventDefault();
			chooseAll(actions, shown.map(({ id }) => id));
			speech = `슬라이드 ${shown.length}장을 골랐습니다.`;
			return;
		}
		const space = event.key === ' ' || event.code === 'Space';
		const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
		if (lifted) {
			if (space || event.key === 'Enter') {
				taken();
				if (!event.repeat) finish(gap);
			} else if (event.altKey ? step && carry(step < 0 ? 'ArrowLeft' : 'ArrowRight', lifted) : !event.shiftKey && carry(event.key, lifted)) taken();
			return;
		}
		if (event.altKey) {
			if (!step) return;
			taken();
			shift(liftRow(actions.current(), row.id), step, BY_KEY);
		} else if (space) {
			taken();
			if (event.repeat) return;
			if (event.shiftKey) return choose(row, 'toggle', false);
			if (!view.writable) return;
			lift(row);
			keyboard = true;
			origin = button(row.id);
			speech = `${carriedObject} 집었습니다. 방향키로 놓을 자리를 고르세요.`;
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

	/** 편집기의 단축키가 고칠 것이 모두 보이는지. 검색에 가려졌거나 초점이 있는 슬라이드가 화면 밖이면 고치지 않고, 무엇이 바뀔지 먼저 보인다. */
	export function clears(now: EditorView, left: string): boolean {
		const { chosen } = now;
		if (!chosen.length) return true;
		const covered = chosen.filter((id) => !shown.some((row) => row.id === id)).length;
		const at = document.activeElement?.closest<HTMLElement>('[data-segment-id]')?.dataset.segmentId;
		const id = at && chosen.includes(at) ? at : now.segment?.id ?? '';
		const cell = button(id);
		const [box, tile] = [list.getBoundingClientRect(), cell?.getBoundingClientRect()];
		const middle = tile ? (tile.top + tile.bottom) / 2 : 0;
		if (!covered && middle > box.top && middle < box.bottom) return true;
		actions.notify(covered ? `고른 슬라이드 ${covered}장이 검색에 가려져 있어 ${left} 않았습니다. 검색을 지우고 다시 누르세요.` :
			`${now.deck.segments.findIndex((row) => row.id === id) + 1}번 슬라이드가 화면 밖에 있어 ${left} 않았습니다. 확인한 뒤 다시 누르세요.`);
		// 안내가 격자를 밀어낸 뒤의 높이로 맞춘다
		void tick().then(() => { show(cell); });
		return false;
	}

	/** Esc는 집은 것을 놓고, 찾던 말을 지우고, 여럿 고른 것을 푼 다음 전체 보기를 닫는다. 초점이 편집기의 머리줄에 있어도 같다. */
	function escape(event: KeyboardEvent) {
		if (menu || event.isComposing || event.keyCode === 229 || event.defaultPrevented || !(event.target instanceof Node)) return;
		if (keyboard && event.key === 'Tab' && list.contains(event.target)) return finish(null);
		if (event.key !== 'Escape' || (lifted && !keyboard)) return;
		const bar = event.target instanceof Element && !!event.target.closest('[data-editor-bar]') && !writing(event.target);
		if (!panel.contains(event.target) && event.target !== document.body && !bar) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat) return;
		if (lifted) finish(null);
		else if (filter) search('');
		else if (view.chosen.length > 1) leaveChoice();
		else close();
	}
	let editor: ReturnType<typeof RunEditor>;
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
				<div class="flex items-start gap-2 bg-muted px-3 py-2">
					<p role="status" class="min-w-0 grow py-0.5 text-warning [@media(hover:none)]:py-1">{notice}</p>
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
		<div class="foot flex min-h-bar flex-wrap items-center gap-1 border-t px-3 py-1.5" role="group" aria-label="고른 슬라이드">
			<p class={['mr-auto min-w-0 tabular-nums', lifted || view.chosen.length > 1 ? 'font-medium' : 'text-muted-foreground']} data-grid-status>{#if lifted}<span class="font-semibold">{carriedObject}</span> {status}{:else}{status}{/if}</p>
			{#if !lifted && !hidden && view.chosen.length && (picked || view.chosen.length > 1 || view.segment?.skip)}
				<DropdownMenu.Root bind:open={menu} onOpenChange={(open) => { if (open) { picked = true; menuIds = view.chosen; } }}>
					<DropdownMenu.Trigger aria-label="고른 슬라이드 메뉴" title="고른 슬라이드 메뉴" class="grid size-8 place-items-center rounded-md hover:bg-muted {touch}">
						<Ellipsis size={16} aria-hidden="true" />
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-56" aria-label="슬라이드 메뉴">
						<DropdownMenu.Group>
							<DropdownMenu.GroupHeading>슬라이드 {view.chosen.length}장</DropdownMenu.GroupHeading>
							<DropdownMenu.Item class={touch} disabled={!view.writable || !consecutive(deck, view.chosen)} onSelect={() => { if (aimed()) naming?.open(); }}>구역으로 묶기…</DropdownMenu.Item>
							<SkipItems {view} {actions} {aimed} show={run => editor.show(run)} />
						</DropdownMenu.Group>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
			{#if view.chosen.length > 1 && !lifted}<Button variant="ghost" class={touch} onclick={() => { leaveChoice(); if (stop) focusSegment(stop); }}>선택 해제</Button>{/if}
			{#if lifted && keyboard}
				<Button variant="ghost" class={touch} onclick={() => finish(null)}>취소</Button>
				<Button class={touch} disabled={gap === null} onclick={() => finish(gap)} bind:ref={placer}>놓기</Button>
			{/if}
			<Button variant="outline" class={touch} title="Alt+←" disabled={!view.writable || !steps.back} onclick={() => shiftChosen(-1)}>앞으로 옮기기</Button>
			<Button variant="outline" class={touch} title="Alt+→" disabled={!view.writable || !steps.on} onclick={() => shiftChosen(1)}>뒤로 옮기기</Button>
		</div>
		<p class="sr-only" id={uid + '-keys'}>방향키로 슬라이드를 오가고 Enter로 엽니다. Shift를 함께 누르면 이어서 고르고, {shortcut('A')}로 모두 고릅니다. 떨어진 슬라이드는 {onApple() ? '⌘' : 'Ctrl'}와 방향키로 초점만 옮긴 뒤 Shift와 스페이스로 고릅니다.{view.writable ? ' 스페이스로 집고 방향키로 놓을 자리를 고른 뒤 스페이스로 놓습니다. Esc로 취소합니다.' : ''}</p>
		<SectionName {view} {actions} bind:this={naming} back={() => { if (current) focusSegment(current); }} />
		<p class="sr-only" role="status">{speech}</p>
	</section>
	<DragOverlay dropAnimation={null}>
		<div class={['absolute w-max -translate-y-full rounded-md border bg-background px-2.5 py-1.5 font-medium shadow-md', fingers.still && 'invisible']} aria-hidden="true"
			style:left="{tagAt.x}px" style:top="{tagAt.y}px" bind:this={tag} data-grid-tag>{carried}</div>
	</DragOverlay>
</DragDropProvider>

<RunEditor bind:this={editor} {view} {actions} restore={() => { if (stop) focusSegment(stop); }} />

<style>
	.grid-panel { display: grid; grid-template: auto auto minmax(0, 1fr) auto / minmax(0, 1fr); height: 100%; min-height: 0; }
	.tiles { overscroll-behavior: contain; padding: 0.5rem 0.375rem 1rem; }
	ol { --between: 0.5rem; display: grid; gap: 0.625rem var(--between); }
	/* 쌓인 편집기에서 알림이 이 높이만큼 위에 선다(EditorPanels). */
	.foot { anchor-name: --list-foot; }
</style>
