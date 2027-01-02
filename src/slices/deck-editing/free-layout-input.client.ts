import { boxGroups, type GroupAction } from './box-groups.client.ts';
import { createBoxChoice } from './box-choice.client.ts';
import { isDouble, isNear, type PressSpot } from './double-press.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import type { JsonValue } from './format.wire.ts';
import { alignBoxes, distributeBoxes, type AlignBase, type Edge } from './free-layout-align.client.ts';
import { boxesAt, boxesIn, dragBox, hitBox, isBox, moveBoxes, sceneSpace, shownBoxes, type Axis, type Box, type Drawing, type Hit, type Point } from './free-layout.client.ts';
import { layoutMessage, noMarks, readLayoutReceipt, sameLayout, type LayoutCommandJson, type LayoutMarks, type Rect } from './free-layout.wire.ts';
import { neighborsOf, snapBoxes, type Neighbors } from './free-layout-snap.client.ts';
import { boxRemoval } from './free-layout-boxes.client.ts';
import { sameItem, sameValue } from './inspector.client.ts';
import { frameZoom, logicalPoint, type PreviewLayoutJson, type PreviewResultJson } from './preview.client.ts';
import { usedId } from './takes.client.ts';

/** 화면의 px를 장면의 px로 풀며 남는 소수 오차를 버린 끈 거리. 남기면 맞춤 거리의 경계에서 화면 너비마다 다른 자리에 놓인다 */
const span = (by: number) => Math.round(by * 100) / 100;

/** 포인터가 있던 화면의 자리 */
type Spot = { clientX: number; clientY: number; pointerType: string };
type Press = { pointer: number; x: number; y: number; width: number; height: number; previous: readonly number[] };
/**
 * held는 함께 옮기는 상자들이고 그 가운데 잡은 것이 hit이다. tap은 움직이지 않고 떼면 고를 상자이고, still이면 아직 손이 떨린 만큼만 움직였다.
 * slid는 손이 떨린 것보다 멀리 끌었다는 뜻이다. 그때부터 이웃에 맞춘다. near는 끌기를 시작할 때 셈한 이웃이고, last는 맞춤을 켜고 끄는 키를 눌렀을 때 다시 셈할 마지막 자리다.
 * again은 글 상자를 두 번 누른 둘째 손이다. 움직이지 않고 떼면 그 글을 고치러 간다
 */
type Drag = Press & { hit: Hit; held: Drawing[]; tap: readonly number[] | null; still: boolean; again: boolean; moved: boolean; slid: boolean; near: Neighbors; last: Spot };
/** 빈 곳에서 끌어 둘러 고르는 손. kept는 그 전에 고른 채로 두는 상자다 */
type Lasso = Press & { kept: readonly number[]; still: boolean; area: Rect | null };
type Pending = { command: LayoutCommandJson; drag: Drag; rects: Rect[] };
/** 구간이 바뀌는 중에도 picks가 어느 구간의 번호인지 함께 알린다. */
type State = {
	segment: string | undefined;
	/** 무대에서 고른 상자. 나중에 나타나는 구성원도 들어 있고 마지막에 누른 것이 끝에 온다 */
	picks: readonly number[];
	grid: boolean;
	groupAction: GroupAction | null;
	later: number;
	/** 누를 때마다 더하거나 뺀다 */
	several: boolean;
	/** 하나를 끄는 동안의 자리와 크기 */
	rect: Rect | null;
	/** 고른 상자. 지금 자리에 보이지 않거나 새 그림을 기다리느라 무대에 표시하지 못했으면 picks는 비었어도 여기에는 있다 */
	chosen: readonly number[];
	/** chosen이 가리키는 목록과, 그 목록을 맞춰 본 때의 EditorView.outside */
	items: readonly JsonValue[];
	outside: number | undefined;
	/** 정렬이 지금 옮길 상자. 지금 정렬할 수 없으면 비었다 */
	aim: readonly number[];
	/** 되돌려서 놓은 번호. 그 자리에는 이제 다른 상자가 있고 지금 보이지 않는다 */
	lost: number | null;
};
/** 손가락은 떼면서 이만큼 흔들린다(화면 px). 마우스는 isNear가 가린다 */
const SLIP = 10;
let serial = 0;

export function drawing(view: EditorView) {
	const result = view.preview?.result;
	const segment = view.segment;
	// 이전 판의 슬라이드는 옮기기 전에는 값을 고치지 않는다
	const version = view.generation.sceneMetas.scenes.find(({ id }) => id === segment?.scene)?.version;
	if (!result || !segment || segment.scene !== 'free-layout' || segment.sceneVersion !== version ||
		!view.target || 't' in view.target || view.target.segment !== segment.id ||
		result.generation !== view.generation.id || result.segment !== segment.id) return null;
	return result;
}

/** 이웃에 끌려가는 거리. 화면이 아니라 장면의 px라, 같은 자리에 놓으면 무대가 크든 작든 같은 곳에 맞는다 */
const REACH = 12;
/** 이 키를 누르고 있으면 격자에도 이웃에도 맞추지 않는다 */
const isFree = (event: PointerEvent | KeyboardEvent) => event.metaKey || event.ctrlKey || event.altKey;

const unchanged = (box: Rect, rect: Rect) =>
	box.x === rect.x && box.y === rect.y && box.width === rect.width && box.height === rect.height;

/** 화면의 자리를 장면의 px로 바꾼다. 125% 등 바깥 확대와 스크롤은 매번 iframe의 현재 내용 영역을 기준으로 푼다. 무대가 보이지 않으면 null이다. */
export function scenePoint(frame: HTMLIFrameElement, layout: PreviewLayoutJson, space: ReturnType<typeof sceneSpace>, event: { clientX: number; clientY: number }) {
	const { left, top, width, height } = frame.getBoundingClientRect();
	if (!width || !height) return null;
	const sx = frameZoom(width, layout.width), sy = frameZoom(height, layout.height);
	const at = logicalPoint(layout, (event.clientX - left) / sx, (event.clientY - top) / sy);
	return { ...logicalPoint(space, at.x, at.y), width, height, scale: layout.s * space.s * Math.min(sx, sy) };
}

/** 허브가 잡은 포인터 하나만 쓴다. 새 그림·배치·문서나 편집 판이 오면 진행 중인 손을 놓는다. write는 두 번 누른 글 상자의 번호를 받는다. */
export function bindLayoutTools(
	frame: HTMLIFrameElement, actions: Pick<EditorActions, 'current' | 'commit' | 'notify'>, publish: (state: State) => void,
	busy?: (value: boolean) => void, write?: (index: number) => void
) {
	const cover = frame.parentElement?.querySelector<HTMLElement>('[data-slot="covered-frame-cover"]');
	const host = frame.ownerDocument.defaultView;
	if (!cover || !host) return null;
	const origin = host.location.origin;
	const touch = cover.style.touchAction;
	const cursor = cover.style.cursor;
	const events = new AbortController();
	const options = { signal: events.signal };
	let view = actions.current();
	let picture: PreviewResultJson | null = null;
	let page: Document | null = null;
	const choice = createBoxChoice();
	let grid = false;
	let several = false;
	let drag: Drag | null = null;
	let lasso: Lasso | null = null;
	let last: PressSpot | null = null;
	/**
	 * 누르는 사이에 다시 그려 놓친 손. 쓰던 글을 확정하면 그렇게 된다. picks는 그 손을 뗐으면 고른 채였을 상자들이다. 새 그림에서도 같은 상자인 것만
	 * 고르고, 두 번 눌렀으면 index의 글을 고치러 간다.
	 */
	let missed: { index: number; picks: readonly number[]; items: JsonValue[]; text: boolean; again: boolean } | null = null;
	/** 손가락의 둘째 누르기다. 글 칸을 열며 화면이 옮겨지므로 뒤따르는 click을 막지 않으면 그 자리에 온 단추가 눌린다. */
	let doubled = false;
	let pending: Pending | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** 상자를 마지막으로 맞춰 본 때의 EditorView.outside. 지금과 다르면 그 뒤에 덱이 바깥에서 바뀌었다 */
	let { outside } = view;
	const visible = () => view.segment && picture ? shownBoxes(view.segment, picture.progress) : [];
	const itemsOf = ({ segment }: EditorView) => Array.isArray(segment?.props.boxes) ? segment.props.boxes : [];
	const items = () => itemsOf(view);
	/** 고른 묶음은 하나라도 보이면 나중에 나타나는 상자까지 함께 옮긴다. */
	function keepShown(rows: Drawing[], indexes: readonly number[], boxes = items()) {
		const shown = new Set(rows.map(({ index }) => index));
		const kept = new Set(boxGroups(boxes).expand(indexes.filter((index) => shown.has(index))));
		return (index: number) => kept.has(index);
	}
	const shownNow = () => keepShown(visible(), choice.numbers());
	function selected(): Drawing[] {
		return choice.picks.flatMap((index) => {
			const box = items()[index];
			return isBox(box) ? [{ box, index }] : [];
		});
	}
	/** 크기를 바꾸는 손잡이는 하나만 골랐을 때 있다. 누를 때마다 더하는 동안에는 손잡이가 이웃한 상자를 누르는 손을 가로챈다 */
	const handled = () => choice.picks.length === 1 && !several ? choice.picks[0] : null;
	const engaged = () => drag ?? pending?.drag ?? lasso;
	function show(rect: Rect | null = null) {
		busy?.(!!engaged());
		// 전역 알림을 띄우면 누른 채로 무대가 밀려, 가만히 있다 손을 떼도 상자가 옮겨진다.
		const shown = new Set(visible().map(({ index }) => index));
		const later = choice.picks.filter((pick) => !shown.has(pick)).length;
		const chosen = choice.chosen();
		publish({
			segment: view.segment?.id, picks: choice.picks, grid, several, rect, chosen, items: choice.items, outside,
			later: later < choice.picks.length ? later : 0, groupAction: boxGroups(choice.items).action(chosen), aim: aim().map(({ index }) => index), lost: choice.takeLost()
		});
	}
	function send(marks: Partial<LayoutMarks> = {}) {
		if (!picture || !page || page !== frame.contentDocument) return null;
		// 플레이어는 아직 나타나지 않은 상자의 표시를 거절한다. 저장할 자리는 모두 셈하되 그림에는 보이는 짝만 보낸다.
		const shown = new Set(visible().map(({ index }) => index));
		const picks = choice.picks.filter((index) => shown.has(index));
		const rects = marks.rects?.filter((_, at) => shown.has(choice.picks[at])) ?? null;
		const command = layoutMessage(picture, ++serial, { ...noMarks, picks, grid, handles: handled() !== null, ...marks, rects });
		frame.contentWindow?.postMessage(command, origin);
		return command;
	}

	/** 보던 자료가 지금 편집 자료와 같다. 새 그림은 아직 오지 않았을 수 있다 */
	function settled() {
		const now = actions.current();
		return now.writable && now.revision === view.revision && now.workspace === view.workspace && now.deck.id === view.deck.id;
	}
	function fresh() {
		const now = actions.current();
		const result = drawing(now);
		// CSS 확대 시 바깥 clientWidth와 안쪽 innerWidth가 다르게 반올림될 수 있다.
		const viewport = page?.defaultView;
		return settled() &&
			!!picture && !!result && sameLayout(layoutMessage(picture, 1, noMarks), layoutMessage(result, 1, noMarks)) &&
			page === frame.contentDocument && viewport?.innerWidth === result.layout.width &&
			viewport.innerHeight === result.layout.height && viewport.devicePixelRatio === result.layout.dpr;
	}
	function cancel() {
		const held = engaged();
		clearTimeout(timer);
		drag = lasso = pending = null;
		if (!held) return;
		choice.set(held.previous);
		send();
		show();
	}

	function sync(next: EditorView) {
		const result = drawing(next);
		// 쓰는 버전이 바뀌면 상자 수가 같아도 다른 상자들이다.
		const different = view.segment?.id !== next.segment?.id || view.workspace !== next.workspace ||
			view.deck.id !== next.deck.id || view.generation.id !== next.generation.id ||
			(!!view.segment && !!next.segment && usedId(view.segment) !== usedId(next.segment));
		const foreign = next.outside !== outside;
		if (!different && next.revision === view.revision && next.writable === view.writable && page === frame.contentDocument &&
			result && picture && result.seq === picture.seq && result.document === picture.document && result.layout.batch === picture.layout.batch) {
			// 바깥에서 바뀐 것이 이 구간 밖이다. 여기서 맞춰 두지 않으면 다음 편집까지 바깥 것으로 본다
			if (foreign) {
				choice.follow(itemsOf(next), false, true);
				({ outside } = next);
				show();
			}
			return;
		}
		const held = drag && !drag.moved ? drag : null;
		const meant = held ? held.tap ?? choice.picks : [];
		cancel();
		if (picture) send(noMarks);
		if (different || !next.writable) {
			// 저장이 잠깐 잠긴 것으로는 고른 것을 잊지 않는다.
			choice.park(different);
			missed = null;
		} else if (held) {
			const { hit: { index }, held: rows, again } = held;
			missed = { index, picks: meant, items: items(), text: rows.some((row) => row.index === index && row.box.kind === 'text'), again };
			choice.set(meant);
		}
		// 지난 판을 보는 동안의 목록과는 견주지 않는다. 돌아왔거나 되돌린 뒤에 본다
		if (!next.peek || different) {
			choice.follow(itemsOf(next), different, foreign);
			if (missed && foreign) missed = { ...missed, picks: missed.picks.filter((index) => sameValue(missed?.items ?? [], itemsOf(next), index)) };
			({ outside } = next);
		}
		const soon = next.writable && next.segment && boxesAt(next.segment, next.target);
		if (soon) choice.leave(keepShown(soon, choice.numbers(), itemsOf(next)));
		view = next;
		picture = next.writable ? result : null;
		page = frame.contentDocument;
		if (fresh()) choice.arrive();
		const caught = missed && fresh() ? missed : null;
		if (picture && !choice.waiting) {
			if (caught) {
				missed = null;
				const now = items();
				choice.follow(now, true);
				const picks = caught.picks.filter((index) => (!caught.again || index === caught.index) && sameItem(caught.items, now, index));
				choice.mark(picks, keepShown(visible(), picks));
			} else choice.mark(choice.numbers(), shownNow());
		} else if (picture) choice.stay(shownNow());
		if (cover) cover.style.touchAction = picture ? 'none' : touch;
		if (picture && (grid || choice.picks.length)) send();
		show();
		if (caught?.again && choice.picks.length === 1 && caught.index === choice.picks[0]) write?.(caught.index);
	}

	function choose(indexes: readonly number[]) {
		choice.want(indexes, itemsOf(actions.current()));
		missed = null;
		if (!fresh()) return show();
		choice.arrive();
		cancel();
		choice.mark(indexes, shownNow());
		send();
		show();
	}

	/** 고른 상자들의 자리와 크기를 연산 하나로 바꾼다. 되돌리기 한 번으로 돌아온다 */
	function place(rects: ReadonlyMap<number, Partial<Rect>>, indexes = choice.picks) {
		const segment = view.segment;
		const source = items();
		const boxes = source.map((box, index) => {
			const rect = rects.get(index);
			return isBox(box) && rect && !unchanged(box, { ...box, ...rect }) ? { ...box, ...rect } : box;
		});
		if (!segment || boxes.every((box, index) => box === source[index])) return;
		if (actions.commit({ kind: 'setProps', id: segment.id, props: { ...segment.props, boxes } })) {
			missed = null;
			choice.committed(boxes, indexes);
		}
		else send();
		show();
	}

	function group(how: GroupAction) {
		const { segment } = view;
		if (!segment || !settled() || engaged()) return;
		const indexes = choice.chosen();
		const boxes = boxGroups(items()).change(indexes, how);
		if (!boxes || !actions.commit({ kind: 'setProps', id: segment.id, props: { ...segment.props, boxes } })) return;
		// 보이는 일부만 남기면 풀기를 되돌린 직후 그 일부만 끌게 된다.
		const shown = new Set(boxesAt(segment, view.target)?.map(({ index }) => index));
		choice.committed(boxes, indexes.every((index) => shown.has(index)) ? indexes : []);
		several = false;
		sync(actions.current());
	}

	function layer(by: number) {
		cancel();
		const segment = view.segment;
		const boxes = items().slice();
		const [row, more] = selected();
		if (!fresh() || !segment || !row || more) return;
		const to = row.index + by;
		if (to < 0 || to >= boxes.length) return;
		boxes.splice(row.index, 1);
		boxes.splice(to, 0, row.box);
		if (actions.commit({ kind: 'setProps', id: segment.id, props: { ...segment.props, boxes }, list: { at: '/boxes', move: [row.index, to] } })) choice.committed(boxes, [to]);
		else send();
		show();
	}

	function remove() {
		const op = boxRemoval(view.segment, choice.picks);
		if (!fresh() || !op) return;
		if (actions.commit(op)) choice.set([]);
		else send();
		show();
	}

	/**
	 * 정렬이 지금 옮길 상자들. 메뉴가 세는 수와 켜짐도 이것을 본다. 새 그림을 기다리는 동안에도 고른 것과 보일 자리는 편집 자료로 안다. 고른 것 가운데
	 * 하나라도 지금 자리에 보이지 않으면 비었다.
	 */
	function aim(): Drawing[] {
		const shown = settled() && view.segment && boxesAt(view.segment, view.target) || [];
		const chosen = choice.chosen();
		const groups = boxGroups(items());
		if (chosen.length > 1 && chosen.some((index) => groups.members(index).length > 1)) return [];
		const rows = chosen.map((pick) => shown.find(({ index }) => index === pick));
		return rows.every((row) => row !== undefined) ? rows : [];
	}

	/** 고른 상자들을 새 자리로 옮긴다. 옮긴 그림이 오기 전에 이어서 눌러도 앞의 결과에서 셈한다. 셈이 까닭을 주면 옮기지 않고 알린다. */
	function arrange(to: (boxes: Box[], canvas: { w: number; h: number }) => Point[] | string) {
		cancel();
		const rows = aim();
		if (!rows.length || !view.segment) return;
		const next = to(rows.map(({ box }) => box), sceneSpace(view.deck.canvas, view.segment));
		if (typeof next === 'string') actions.notify(next);
		else {
			place(new Map(rows.map(({ index }, at) => [index, next[at]])), rows.map(({ index }) => index));
			// 옛 자료를 보는 채로 두면 옮길 상자가 없다고 알려 단추가 잠깐 꺼지고, 메뉴가 닫히며 돌려준 초점을 잃는다
			sync(actions.current());
		}
	}

	function point(event: Spot, inside: boolean) {
		if (!picture || !view.segment) return null;
		const space = sceneSpace(view.deck.canvas, view.segment);
		const spot = scenePoint(frame, picture.layout, space, event);
		if (!spot) return null;
		const { x, y, width, height, scale } = spot;
		const { w, h } = space;
		if (inside && (x < 0 || y < 0 || x > w || y > h)) return null;
		return { x: Math.min(w, Math.max(0, x)), y: Math.min(h, Math.max(0, y)), width, height, scale,
			radius: (event.pointerType === 'touch' ? 20 : 12) / scale };
	}

	cover.addEventListener('pointerdown', (event) => {
		doubled = false;
		if (event.defaultPrevented || !event.isPrimary || event.button !== 0 || engaged()) return;
		const spot = { time: event.timeStamp, x: event.clientX, y: event.clientY, segment: view.segment?.id };
		const adds = event.shiftKey || several;
		const again = !adds && isDouble(last, spot);
		if (!fresh()) {
			if (!missed || !again) return;
			event.preventDefault();
			missed.again = doubled = missed.text;
			return;
		}
		const p = point(event, true);
		if (!p) return;
		const hit = hitBox(visible(), p, adds ? null : handled(), p.radius);
		const box = visible().find(({ index }) => index === hit?.index)?.box;
		event.preventDefault();
		cover.focus({ preventScroll: true });
		last = spot;
		const previous = [...choice.picks];
		const press = { ...p, pointer: event.pointerId, previous };
		if (!hit || !box) {
			if (!adds) choose([]);
			if (fresh()) lasso = { ...press, kept: adds ? previous : [], still: true, area: null };
			busy?.(!!engaged());
			return;
		}
		// 이미 고른 여럿 가운데 하나를 누르면 함께 끌 수 있게 두고, 움직이지 않고 떼면 그 하나만 고르거나 뺀다.
		const member = previous.includes(hit.index);
		const groups = boxGroups(items());
		const unit = groups.expand([hit.index]);
		const next = member ? previous : adds ? [...previous.filter((index) => !unit.includes(index)), ...unit] : unit;
		const tap = !member ? null : adds ? previous.filter((index) => !unit.includes(index))
			: previous.length > unit.length ? unit : previous.length > 1 ? [hit.index] : null;
		if (!fresh()) {
			// 초점을 잃은 칸이 그 자리에서 글이나 수를 확정했다. 한글을 조합하던 중이면 늘 그렇다.
			missed = { index: hit.index, picks: tap ?? next, items: items(), text: box.kind === 'text', again: false };
			// 그림이 오기 전에 자르거나 복제해도 뺀 상자에는 걸리지 않는다
			choice.want(missed.picks, missed.items);
			show();
			return;
		}
		choose(next);
		const held = selected();
		const { segment } = view;
		if (!segment) return;
		const rest = visible().filter(({ index }) => !held.some((row) => row.index === index)).map(({ box }) => box);
		drag = {
			...press, hit, held, near: neighborsOf(rest, sceneSpace(view.deck.canvas, segment)), last: event, slid: false, tap, still: adds || tap !== null || unit.length > 1,
			again: again && member && !hit.corner && box.kind === 'text', moved: false
		};
		doubled = drag.again;
		busy?.(true);
	}, options);

	/** 누른 자리에서 손이 떨린 만큼만 움직였다 */
	const isStill = (event: Spot) => !!last && (event.pointerType === 'touch' ?
		Math.hypot(event.clientX - last.x, event.clientY - last.y) <= SLIP : isNear(last, { x: event.clientX, y: event.clientY }));

	function surround(hand: Lasso, event: PointerEvent) {
		const p = point(event, false);
		if (!p || p.width !== hand.width || p.height !== hand.height) return cancel();
		hand.still &&= isStill(event);
		if (!hand.still) {
			hand.area = { x: Math.min(p.x, hand.x), y: Math.min(p.y, hand.y), width: Math.abs(p.x - hand.x), height: Math.abs(p.y - hand.y) };
			const inside = boxGroups(items()).expand(boxesIn(visible(), hand.area));
			choice.set([...hand.kept, ...inside.filter((index) => !hand.kept.includes(index))]);
		}
		const done = event.type === 'pointerup';
		if (done) lasso = null;
		if (hand.still) return show();
		send({ area: done ? null : hand.area });
		show();
	}

	/** 잡은 상자들을 그 자리까지 옮기거나 크기를 바꿔 그린다. free이면 격자에도 이웃에도 맞추지 않는다. 배치가 달라졌으면 null이다 */
	function pull(hand: Drag, free: boolean, done: boolean) {
		const p = point(hand.last, false);
		const lead = hand.held.find(({ index }) => index === hand.hit.index)?.box;
		if (!p || !lead || !view.segment || p.width !== hand.width || p.height !== hand.height) return null;
		const delta = hand.again || hand.still ? { x: 0, y: 0 } : { x: span(p.x - hand.x), y: span(p.y - hand.y) };
		const space = sceneSpace(view.deck.canvas, view.segment);
		const boxes = hand.held.map(({ box }) => box);
		const snapped = !hand.hit.corner && hand.slid && !free ? snapBoxes(boxes, lead, delta, { grid, near: hand.near, reach: REACH }, space) : null;
		const rects = snapped?.rects ?? (hand.hit.corner ? [dragBox(lead, hand.hit.corner, delta, grid && !free, space)] : moveBoxes(boxes, lead, delta, grid && !free, space));
		const away = boxes.some((box, at) => !unchanged(box, rects[at]));
		hand.moved ||= away;
		const command = send({ rects, guides: done ? [] : snapped?.guides ?? [] });
		if (!command) return null;
		show(rects.length === 1 ? rects[0] : null);
		return { rects, away, command };
	}

	function move(event: PointerEvent) {
		if (event.defaultPrevented || !fresh()) return cancel();
		if (lasso) return lasso.pointer === event.pointerId ? surround(lasso, event) : undefined;
		if (!drag) {
			const p = point(event, true);
			const hover = p && hitBox(visible(), p, handled(), p.radius);
			if (cover) cover.style.cursor = hover?.corner ? (hover.corner === 'ne' || hover.corner === 'sw' ? 'nesw-resize' : 'nwse-resize') : hover ? 'move' : cursor;
			return;
		}
		if (drag.pointer !== event.pointerId) return;
		// 두 번 누르거나 더하고 빼며 손이 떨린 만큼은 옮기지 않는다. 그보다 움직이면 끌기다.
		drag.again &&= !!last && isNear(last, { x: event.clientX, y: event.clientY });
		drag.still &&= isStill(event);
		drag.slid ||= !isStill(event);
		drag.last = event;
		const done = event.type === 'pointerup';
		const drawn = pull(drag, isFree(event), done);
		if (!drawn) return cancel();
		if (!done) return;
		const { rects, away, command } = drawn;
		const held = drag;
		drag = null;
		if (!away) {
			if (held.tap && !held.moved) choose(held.tap);
			else show();
			if (held.again) write?.(held.hit.index);
			return;
		}
		// 마지막 자리를 같은 배치에서 실제로 그린 뒤에만 놓기를 확정한다.
		pending = { command, drag: held, rects };
		timer = setTimeout(() => {
			cancel();
			actions.notify('상자를 놓지 못했습니다. 다시 시도해 주세요.');
		}, 2000);
	}
	cover.addEventListener('touchend', (event) => { if (doubled && event.cancelable) event.preventDefault(); }, { ...options, passive: false });
	cover.addEventListener('pointermove', move, options);
	cover.addEventListener('pointerup', move, options);
	for (const name of ['pointercancel', 'lostpointercapture'] as const) {
		cover.addEventListener(name, (event) => { if ((drag ?? lasso)?.pointer === event.pointerId) cancel(); }, options);
	}
	host.addEventListener('message', (event: MessageEvent<unknown>) => {
		if (!pending || event.origin !== origin || !event.source || event.source !== frame.contentWindow) return;
		const response = readLayoutReceipt(event.data);
		if (!response || !sameLayout(response, pending.command)) return;
		const bounds = frame.getBoundingClientRect();
		if (!fresh() || bounds.width !== pending.drag.width || bounds.height !== pending.drag.height) return cancel();
		const { rects, drag: { held } } = pending;
		clearTimeout(timer);
		pending = null;
		busy?.(false);
		place(new Map(held.map(({ index }, at) => [index, rects[at]])));
	}, options);

	/** 위에 그린 상자부터 차례로 들른다. 더하면 아직 고르지 않은 것만 들르고 앞에 고른 것을 둔다 */
	function step(adds: boolean) {
		const rows = visible().toReversed().map(({ index }) => index);
		const at = choice.visited === null ? -1 : rows.indexOf(choice.visited);
		const next = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find((index) => !adds || !choice.picks.includes(index));
		if (next === undefined) return;
		const unit = boxGroups(items()).expand([next]);
		choose(adds ? [...choice.picks.filter((index) => !unit.includes(index)), ...unit] : unit);
		choice.visit(next);
	}

	// 고른 상자의 ⌘X와 ⌘D는 편집기의 단축키가 받는다. 고른 상자가 없거나 끄는 중이면 구간을 대신 잘라 내거나 복제하지 않는다. 어느 상자인지는 편집
	// 자료로 정하므로 새 그림을 기다리지 않는다.
	const idle = () => choice.chosen().length > 0 && !engaged() && settled();
	cover.addEventListener('cut', (event) => { if (!idle()) event.preventDefault(); }, options);
	/** 끄는 중에 맞춤을 잠시 끄는 키를 누르거나 떼면 손을 움직이지 않아도 그 자리에서 다시 맞춘다 */
	function retry(event: KeyboardEvent) {
		if (!drag || !['Meta', 'Control', 'Alt'].includes(event.key)) return false;
		// Alt만 눌렀다 떼면 창의 메뉴로 초점이 가는 브라우저가 있다
		event.preventDefault();
		if (!fresh() || !pull(drag, isFree(event), false)) cancel();
		return true;
	}
	cover.addEventListener('keyup', retry, options);
	cover.addEventListener('keydown', (event) => {
		if (retry(event)) return;
		if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.code === 'KeyD') return idle() ? undefined : event.preventDefault();
		if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || ((event.metaKey || event.ctrlKey) && !(event.key === 'Escape' && engaged()))) return;
		if (event.key === 'Delete' || event.key === 'Backspace') {
			// 무대에서는 고른 상자만 지운다. 고른 상자가 없거나 그림이 바뀌는 중이라고 구간을 대신 지우지 않는다.
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat && !engaged()) remove();
			return;
		}
		if (!fresh()) {
			// 새 그림을 기다리는 동안에도 푼다. 다른 것도 그만두도록 키를 넘긴다.
			if (event.key === 'Escape' && !engaged() && choice.numbers().length) choose([]);
			return;
		}
		const held = engaged();
		const rows = selected();
		const space = view.segment && sceneSpace(view.deck.canvas, view.segment);
		if (event.key === 'Escape' && (held || rows.length || several)) {
			if (held) cancel();
			else {
				several = false;
				choose([]);
			}
		} else if (event.key === 'Escape' && choice.chosen().length) {
			// 보이지 않는 상자를 풀고, 다른 것도 그만두도록 키를 넘긴다.
			choose([]);
			return;
		} else if (!held && event.shiftKey && event.key === ' ') {
			// 방금 들른 상자를 빼거나 다시 더한다. 거기서 이어 다음 상자로 갈 수 있다.
			const at = choice.visited;
			if (at !== null) {
				const unit = boxGroups(items()).expand([at]);
				const rest = choice.picks.filter((index) => !unit.includes(index));
				choose(choice.picks.includes(at) ? rest : [...rest, ...unit]);
				choice.visit(at);
			}
		} else if (!held && (event.key === 'Enter' || event.key === ' ')) {
			step(event.shiftKey || several);
		} else if (rows.length && space && !held && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
			const size = (event.shiftKey ? 10 : grid ? 8 : 1);
			const x = event.key === 'ArrowLeft' ? -size : event.key === 'ArrowRight' ? size : 0;
			const y = event.key === 'ArrowUp' ? -size : event.key === 'ArrowDown' ? size : 0;
			const boxes = rows.map(({ box }) => box);
			const [{ index, box }] = rows;
			// 크기는 하나만 고른 때 바꾼다. 여럿이면 받아서 버린다
			if (!event.altKey) {
				const rects = moveBoxes(boxes, boxes[boxes.length - 1], { x, y }, grid, space);
				place(new Map(rows.map((row, at) => [row.index, rects[at]])));
			} else if (rows.length === 1) place(new Map([[index, { width: Math.max(1, box.width + x), height: Math.max(1, box.height + y) }]]));
		} else return;
		event.preventDefault();
		event.stopPropagation();
	}, options);
	cover.addEventListener('blur', () => {
		// 다른 칸으로 옮겨 갔으면 늦게 온 그림이 초점을 빼앗지 않는다.
		if (missed) missed.again = false;
		cancel();
	}, options);
	host.addEventListener('blur', cancel, options);
	frame.addEventListener('load', cancel, options);
	frame.ownerDocument.addEventListener('visibilitychange', cancel, options);
	return {
		sync, choose, layer, group,
		snap() { cancel(); grid = !grid; send(); show(); },
		gather() { cancel(); several = !several; send(); show(); },
		align(edge: Edge, base: AlignBase) { arrange((boxes, canvas) => alignBoxes(boxes, edge, base, canvas)); },
		distribute(axis: Axis) {
			arrange((boxes) => {
				const done = distributeBoxes(boxes, axis);
				return !('short' in done) ? done : `상자가 겹치지 않으려면 ${axis === 'x' ? '가로' : '세로'}로 ${Math.max(1, Math.ceil(done.short))}px이 더 필요해 옮기지 않았습니다. 양 끝 상자를 더 벌리거나 상자를 줄이세요.`;
			});
		},
		dispose() {
			events.abort();
			clearTimeout(timer);
			send(noMarks);
			cover.style.touchAction = touch;
			cover.style.cursor = cursor;
		}
	};
}
