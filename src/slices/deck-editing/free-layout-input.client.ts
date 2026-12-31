import { isDouble, isNear, type PressSpot } from './double-press.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import type { JsonValue } from './format.wire.ts';
import { dragBox, hitBox, sceneSpace, shownBoxes, type Box, type Hit } from './free-layout.client.ts';
import { layoutMessage, readLayoutReceipt, sameLayout, type LayoutCommandJson, type Rect } from './free-layout.wire.ts';
import { sameItem } from './inspector.client.ts';
import { logicalPoint, type PreviewLayoutJson, type PreviewResultJson } from './preview.client.ts';
import { usedId } from './takes.client.ts';

/** again은 글 상자를 두 번 누른 둘째 손이다. 움직이지 않고 떼면 그 글을 고치러 간다 */
type Drag = Hit & {
	pointer: number; box: Box; x: number; y: number; width: number; height: number; previous: number | null; again: boolean; moved: boolean;
};
type Pending = { command: LayoutCommandJson; drag: Drag; rect: Rect };
/** 구간이 바뀌는 중에도 pick이 어느 구간의 번호인지 함께 알린다. */
type State = {
	segment: string | undefined; pick: number | null; grid: boolean; rect: Rect | null;
	/** 고른 상자. 지금 자리에 보이지 않거나 새 그림을 기다리느라 무대에 표시하지 못했으면 pick은 null이어도 여기에는 있다 */
	chosen: number | null;
	/** 되돌려서 놓은 번호. 그 자리에는 이제 다른 상자가 있고 지금 보이지 않는다 */
	lost: number | null;
};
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

const unchanged = (box: Rect, rect: Rect) =>
	box.x === rect.x && box.y === rect.y && box.width === rect.width && box.height === rect.height;

/** 화면의 자리를 장면의 px로 바꾼다. 125% 등 바깥 확대와 스크롤은 매번 iframe의 현재 내용 영역을 기준으로 푼다. 무대가 보이지 않으면 null이다. */
export function scenePoint(frame: HTMLIFrameElement, layout: PreviewLayoutJson, space: ReturnType<typeof sceneSpace>, event: { clientX: number; clientY: number }) {
	const { left, top, width, height } = frame.getBoundingClientRect();
	if (!width || !height) return null;
	const sx = width / layout.width, sy = height / layout.height;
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
	let pick: number | null = null;
	/** 다시 그리는 동안 고른 상자. 새 그림이 오면 고른다. */
	let wanted: number | null | undefined;
	/** 골랐지만 지금 자리에는 보이지 않는 상자. 나타나면 무대에서도 고른다 */
	let unseen: number | null = null;
	/** 고른 번호가 가리키던 목록 */
	let base: JsonValue[] = [];
	/** 되돌리거나 항목을 더하고 빼서 그 번호에 다른 상자가 왔을 수 있다. 새 그림에 보일 때만 고르고, 그때까지는 고른 것이 없다고 알린다 */
	let loose = false;
	/** 새 그림에서도 그 상자를 찾지 못해 놓은 번호. 한 번만 알린다 */
	let lost: number | null = null;
	let grid = false;
	let drag: Drag | null = null;
	let last: PressSpot | null = null;
	/** 누르는 사이에 다시 그려 놓친 손. 쓰던 글을 확정하면 그렇게 된다. 새 그림의 그 번호가 같은 상자이면 고르고, 두 번 눌렀으면 그 글을 고치러 간다. */
	let missed: { index: number; items: JsonValue[]; text: boolean; again: boolean } | null = null;
	/** 손가락의 둘째 누르기다. 글 칸을 열며 화면이 옮겨지므로 뒤따르는 click을 막지 않으면 그 자리에 온 단추가 눌린다. */
	let doubled = false;
	let pending: Pending | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const visible = () => view.segment && picture ? shownBoxes(view.segment, picture.progress) : [];
	const itemsOf = ({ segment }: EditorView) => Array.isArray(segment?.props.boxes) ? segment.props.boxes : [];
	const items = () => itemsOf(view);
	const selected = () => visible().find(({ index }) => index === pick)?.box;
	/** 대조하기 전의 고른 번호 */
	const numbered = () => wanted === undefined ? pick ?? unseen : wanted;
	const chosen = () => loose ? null : numbered();
	/** 보이지 않는 상자는 무대에 표시하지 않고 번호만 기억한다 */
	function mark(index: number | null) {
		const same = !loose;
		loose = false;
		pick = index;
		unseen = null;
		if (index === null || selected()) return;
		pick = null;
		if (same && index < items().length) unseen = index;
		else lost = index;
	}
	function show(rect: Rect | null = null) {
		busy?.(!!(drag || pending));
		publish({ segment: view.segment?.id, pick, grid, rect, chosen: chosen(), lost });
		lost = null;
	}
	function send(rect: Rect | null = null, clear = false) {
		if (!picture || !page || page !== frame.contentDocument) return null;
		const command = layoutMessage(picture, ++serial, clear ? null : pick, rect, !clear && grid);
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
			!!picture && !!result && sameLayout(layoutMessage(picture, 1, null, null, false), layoutMessage(result, 1, null, null, false)) &&
			page === frame.contentDocument && viewport?.innerWidth === result.layout.width &&
			viewport.innerHeight === result.layout.height && viewport.devicePixelRatio === result.layout.dpr;
	}
	function cancel() {
		const held = drag ?? pending?.drag;
		clearTimeout(timer);
		drag = pending = null;
		if (!held) return;
		pick = held.previous;
		send();
		show();
	}

	function sync(next: EditorView) {
		const result = drawing(next);
		// 쓰는 버전이 바뀌면 상자 수가 같아도 다른 상자들이다.
		const different = view.segment?.id !== next.segment?.id || view.workspace !== next.workspace ||
			view.deck.id !== next.deck.id || view.generation.id !== next.generation.id ||
			(!!view.segment && !!next.segment && usedId(view.segment) !== usedId(next.segment));
		if (!different && next.revision === view.revision && next.writable === view.writable && page === frame.contentDocument &&
			result && picture && result.seq === picture.seq && result.document === picture.document && result.layout.batch === picture.layout.batch) return;
		const held = drag && !drag.moved ? drag : null;
		cancel();
		if (picture) send(null, true);
		if (different || !next.writable) {
			// 저장이 잠깐 잠긴 것으로는 고른 것을 잊지 않는다.
			unseen = different ? null : pick ?? unseen;
			pick = null;
			wanted = undefined;
			missed = null;
		} else if (held) {
			missed = { index: held.index, items: items(), text: held.box.kind === 'text', again: held.again };
			pick = held.index;
		}
		const index = numbered();
		if (different) loose = false;
		else if (index !== null) loose ||= !sameItem(base, itemsOf(next), index);
		base = itemsOf(next);
		view = next;
		picture = next.writable ? result : null;
		page = frame.contentDocument;
		if (wanted !== undefined && fresh()) {
			pick = wanted;
			unseen = null;
			wanted = undefined;
		}
		const caught = missed && fresh() ? missed : null;
		if (caught) {
			missed = null;
			pick = sameItem(caught.items, items(), caught.index) ? caught.index : null;
			loose = false;
		}
		if (picture && wanted === undefined) mark(caught ? pick : pick ?? unseen);
		else if (picture && !selected()) pick = null;
		if (cover) cover.style.touchAction = picture ? 'none' : touch;
		if (picture && (grid || pick !== null)) send();
		show();
		if (caught?.again && caught.index === pick) write?.(pick);
	}

	function choose(index: number | null) {
		wanted = index;
		base = itemsOf(actions.current());
		loose = false;
		missed = null;
		if (!fresh()) return show();
		wanted = undefined;
		cancel();
		mark(index);
		send();
		show();
	}

	function commit(rect: Rect | null, by = 0) {
		const segment = view.segment;
		const source = segment?.props.boxes;
		const box = selected();
		if (!fresh() || !segment || !Array.isArray(source) || !box || pick === null) return;
		const boxes = source.slice();
		const index = pick + by;
		if (index < 0 || index >= boxes.length) return;
		if (rect) {
			if (unchanged(box, rect)) return;
			boxes[index] = { ...box, ...rect };
		} else {
			boxes.splice(pick, 1);
			boxes.splice(index, 0, box);
		}
		const ok = actions.commit({
			kind: 'setProps', id: segment.id, props: { ...segment.props, boxes },
			...(!rect && { list: { at: '/boxes', move: [pick, index] } })
		});
		if (ok) {
			pick = index;
			base = boxes;
			loose = false;
		} else send();
		show();
	}

	function remove() {
		const segment = view.segment;
		const source = segment?.props.boxes;
		if (!fresh() || !segment || !Array.isArray(source) || !selected() || pick === null) return;
		const boxes = source.filter((_, index) => index !== pick);
		if (actions.commit({ kind: 'setProps', id: segment.id, props: { ...segment.props, boxes }, list: { at: '/boxes', remove: pick } })) pick = null;
		else send();
		show();
	}

	function point(event: PointerEvent, inside: boolean) {
		if (!picture || !view.segment) return null;
		const space = sceneSpace(view.deck.canvas, view.segment);
		const spot = scenePoint(frame, picture.layout, space, event);
		if (!spot) return null;
		const { x, y, width, height, scale } = spot;
		const { w, h } = space;
		if (inside && (x < 0 || y < 0 || x > w || y > h)) return null;
		return { x: Math.min(w, Math.max(0, x)), y: Math.min(h, Math.max(0, y)), width, height,
			radius: (event.pointerType === 'touch' ? 20 : 12) / scale };
	}

	cover.addEventListener('pointerdown', (event) => {
		doubled = false;
		if (event.defaultPrevented || !event.isPrimary || event.button !== 0 || drag || pending) return;
		const spot = { time: event.timeStamp, x: event.clientX, y: event.clientY, segment: view.segment?.id };
		const again = isDouble(last, spot);
		if (!fresh()) {
			if (!missed || !again) return;
			event.preventDefault();
			missed.again = doubled = missed.text;
			return;
		}
		const p = point(event, true);
		if (!p) return;
		const hit = hitBox(visible(), p, pick, p.radius);
		const box = visible().find(({ index }) => index === hit?.index)?.box;
		event.preventDefault();
		cover.focus({ preventScroll: true });
		last = spot;
		if (!hit || !box) return choose(null);
		if (!fresh()) {
			// 초점을 잃은 칸이 그 자리에서 글이나 수를 확정했다. 한글을 조합하던 중이면 늘 그렇다.
			missed = { index: hit.index, items: items(), text: box.kind === 'text', again: false };
			return;
		}
		const previous = pick;
		choose(hit.index);
		drag = {
			...hit, ...p, pointer: event.pointerId, box, previous,
			again: again && previous === hit.index && !hit.corner && box.kind === 'text', moved: false
		};
		doubled = drag.again;
		busy?.(true);
	}, options);

	function move(event: PointerEvent) {
		if (event.defaultPrevented || !fresh()) return cancel();
		const p = point(event, !drag);
		if (!drag) {
			const hover = p && hitBox(visible(), p, pick, p.radius);
			if (cover) cover.style.cursor = hover?.corner ? (hover.corner === 'ne' || hover.corner === 'sw' ? 'nesw-resize' : 'nwse-resize') : hover ? 'move' : cursor;
			return;
		}
		if (drag.pointer !== event.pointerId) return;
		if (!p || !view.segment || p.width !== drag.width || p.height !== drag.height) return cancel();
		// 두 번 누르며 손이 떨린 만큼은 옮기지 않는다. 그보다 움직이면 끌기다.
		drag.again &&= !!last && isNear(last, { x: event.clientX, y: event.clientY });
		const delta = drag.again ? { x: 0, y: 0 } : { x: p.x - drag.x, y: p.y - drag.y };
		const rect = dragBox(drag.box, drag.corner, delta, grid, sceneSpace(view.deck.canvas, view.segment));
		drag.moved ||= !unchanged(drag.box, rect);
		const command = send(rect);
		if (!command) return cancel();
		show(rect);
		if (event.type !== 'pointerup') return;
		const held = drag;
		drag = null;
		if (unchanged(held.box, rect)) {
			show();
			if (held.again) write?.(held.index);
			return;
		}
		// 마지막 자리를 같은 배치에서 실제로 그린 뒤에만 놓기를 확정한다.
		pending = { command, drag: held, rect };
		timer = setTimeout(() => {
			cancel();
			actions.notify('상자를 놓지 못했습니다. 다시 시도해 주세요.');
		}, 2000);
	}
	cover.addEventListener('touchend', (event) => { if (doubled && event.cancelable) event.preventDefault(); }, { ...options, passive: false });
	cover.addEventListener('pointermove', move, options);
	cover.addEventListener('pointerup', move, options);
	for (const name of ['pointercancel', 'lostpointercapture'] as const) {
		cover.addEventListener(name, (event) => { if (drag?.pointer === event.pointerId) cancel(); }, options);
	}
	host.addEventListener('message', (event: MessageEvent<unknown>) => {
		if (!pending || event.origin !== origin || !event.source || event.source !== frame.contentWindow) return;
		const response = readLayoutReceipt(event.data);
		if (!response || !sameLayout(response, pending.command)) return;
		const bounds = frame.getBoundingClientRect();
		if (!fresh() || bounds.width !== pending.drag.width || bounds.height !== pending.drag.height) return cancel();
		const { rect } = pending;
		clearTimeout(timer);
		pending = null;
		busy?.(false);
		commit(rect);
	}, options);

	// 고른 상자의 ⌘X와 ⌘D는 편집기의 단축키가 받는다. 고른 상자가 없거나 끄는 중이면 구간을 대신 잘라 내거나 복제하지 않는다. 어느 상자인지는 편집
	// 자료로 정하므로 새 그림을 기다리지 않는다.
	const idle = () => chosen() !== null && !drag && !pending && settled();
	cover.addEventListener('cut', (event) => { if (!idle()) event.preventDefault(); }, options);
	cover.addEventListener('keydown', (event) => {
		if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.code === 'KeyD') return idle() ? undefined : event.preventDefault();
		if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey) return;
		if (event.key === 'Delete' || event.key === 'Backspace') {
			// 무대에서는 고른 상자만 지운다. 고른 상자가 없거나 그림이 바뀌는 중이라고 구간을 대신 지우지 않는다.
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat && !drag && !pending) remove();
			return;
		}
		if (!fresh()) {
			// 새 그림을 기다리는 동안에도 푼다. 다른 것도 그만두도록 키를 넘긴다.
			if (event.key === 'Escape' && !drag && !pending && numbered() !== null) choose(null);
			return;
		}
		const held = drag || pending;
		const box = selected();
		const space = view.segment && sceneSpace(view.deck.canvas, view.segment);
		if (event.key === 'Escape' && (held || box)) {
			if (held) cancel();
			else choose(null);
		} else if (event.key === 'Escape' && chosen() !== null) {
			// 보이지 않는 상자를 풀고, 다른 것도 그만두도록 키를 넘긴다.
			choose(null);
			return;
		} else if (!held && (event.key === 'Enter' || event.key === ' ')) {
			// 맨 위에서 시작해 누를 때마다 그 아래 상자로 간다. 맨 아래 다음은 다시 맨 위다.
			const rows = visible();
			const at = rows.findIndex(({ index }) => index === pick);
			choose((at > 0 ? rows[at - 1] : rows.at(-1))?.index ?? null);
		} else if (box && space && !held && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
			const step = (event.shiftKey ? 10 : grid ? 8 : 1);
			const x = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
			const y = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
			const { width, height } = box;
			commit(event.altKey ? { x: box.x, y: box.y, width: Math.max(1, width + x), height: Math.max(1, height + y) }
				: dragBox(box, null, { x, y }, grid, space));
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
		sync, choose,
		snap() { cancel(); grid = !grid; send(); show(); },
		layer(by: number) { cancel(); commit(null, by); },
		dispose() {
			events.abort();
			clearTimeout(timer);
			send(null, true);
			cover.style.touchAction = touch;
			cover.style.cursor = cursor;
		}
	};
}
