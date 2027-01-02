// T3 Code 브라우저 패널의 「미리 보기에 주석 달기」는 누른 자리의 HTML 요소를 대화에 싣는다. 캔버스에 그린 물체에는 요소가 없고, 이름을
// 붙인 도형도 태그가 뜻 없는 이름이다. 그래서 그 도구가 켜져 있는 동안에만 그림을 세워 두고 마우스 아래 물체의 자리에 투명한 요소를
// 세운다. 태그는 물체의 이름이나 종류, id 는 번호다. 이름 없는 글과 도형은 도구가 요소를 직접 고르게 둔다. 도구가 그 모양을 고쳐 보는
// 단추를 함께 내기 때문이다. 어느 쪽이든 무엇인지는 수정 요청에 적는 것과 같은 JSON 으로 요소에 적어 둔다. 도구를 켜지 않으면 문서에
// 아무것도 더하지 않는다.
import { ANNOTATING } from './mount.client.ts';
import type { Found, ObjectStage } from './object.client.ts';
import type { ObjectPicker } from './object-picker.client.ts';

/** 도구가 켜져 있는 동안 html 에 붙는 속성. 값은 지금 든 도구다 */
const TOOL = 'data-t3code-annotation-tool';
const TOOL_BAR = '[data-t3code-annotation-ui]';
/** 도구는 속성값을 열다섯 자에서 자르고, 자르지 않는 이름은 몇 개뿐이다. 그 가운데 어느 요소에 붙여도 하는 일이 없는 이름이다 */
const NOTE = 'data-testid';

/** 발표 화면의 덱. 지금 선 그림을 주고, 켜 둔 동안 그 그림을 세워 둔다 */
export type ObjectDeck = { standing(): ObjectStage | null; freeze(on: boolean): void };
/** 물체 하나의 자리에 세운 요소. 앞뒤 구간이 함께 붙어 있으므로 어느 무대의 것인지까지 본다 */
type Stand = { readonly stage: Element; readonly key: string; readonly element: HTMLElement };
type Point = { readonly x: number; readonly y: number };
/** 마우스 아래에서 찾은 것. direct 는 도구가 직접 고를 장면의 요소다. 글과 도형이거나, 장면이 이 도구를 위해 제 이름으로 세운 것이다 */
type Look = { readonly on: ObjectStage; readonly stage: Element; readonly found: Found; readonly direct: Element | null };

/** 대화에 실을 글. 모르는 칸은 적지 않는다 */
const noteOf = ({ name, id, data, from, code }: Found['object'], { id: segment, scene }: ObjectStage): string =>
	JSON.stringify({ name, id, data, from, code, segment, scene }, (_, value: unknown) =>
		(value === null || (typeof value === 'object' && Object.keys(value).length === 0) ? undefined : value));

/** 태그로 쓸 수 없는 글자는 밑줄로 바꾼다. 브라우저가 뜻을 아는 이름(title, video)은 뒤에 밑줄을 붙여 여느 요소로 만든다 */
function build(doc: Document, name: string): HTMLElement {
	const tag = name.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^(?=\P{L})/u, '_');
	const plain = doc.createElement(tag);
	const element = plain instanceof HTMLUnknownElement ? plain : doc.createElement(`${tag}_`);
	// 사각형 도구는 자식 없는 요소를 모은다. 이미 누른 요소가 거기 걸려 그린 사각형이 버려지지 않게 한다
	element.append(doc.createElement('i'));
	return element;
}

/**
 * 물체의 둘레에 맞춘다. 장면이 위로 올려 둔 것보다도 앞에 세운다. 무대 밖으로 나간 몫은 자른다. 그대로 두면 도구의 입력 창이 화면 끝까지 밀려
 * 도구 막대를 덮는다
 */
function fit(element: HTMLElement, { x, y, w, h }: Found['object']['rect'], { canvas: { width, height } }: ObjectStage): void {
	const [left, top] = [Math.max(0, x), Math.max(0, y)];
	Object.assign(element.style, {
		display: 'block', position: 'absolute', zIndex: '2147483647', pointerEvents: 'auto', left: `${left}px`, top: `${top}px`,
		width: `${Math.min(width, x + w) - left}px`, height: `${Math.min(height, y + h) - top}px`
	});
}

/** 거두는 함수와, 새 자리에 닿았을 때 부를 함수를 돌려준다 */
export function standObjects(win: Window, picker: ObjectPicker, deck: ObjectDeck): { close(): void; arrived(): void } {
	const doc = win.document;
	const root = doc.documentElement;
	/** 이미 누른 요소. 주석을 마칠 때까지 남긴다 */
	const kept = new Set<Stand>();
	/** 물체를 찾을 채비가 끝나기 전에 누른 자리. 도구는 주석을 보낼 때 요소를 읽으므로 그 전에 채운다 */
	const waiting = new Map<HTMLElement, { readonly on: ObjectStage; readonly input: ObjectStage['segment']['input']; readonly point: Point }>();
	/** JSON 을 적어 둔 장면의 요소와 그 앞의 값 */
	const noted = new Map<Element, string | null>();
	/** 그 밖에 문서에 더한 요소 */
	const added = new Set<Element>();
	let hover: Stand | null = null;
	let last: Point | null = null;
	let preparing = false;
	// 사각형 도구는 보이지 않는 요소도 자리만 보고 모은다. 미리 올려 둔 앞뒤 구간은 도구가 켜져 있는 동안 창 밖으로 옮겨 둔다
	const aside = new CSSStyleSheet();
	aside.replaceSync('.ph-stage[inert][style*="opacity: 0;"] { translate: -300vw 0; }');
	const setAside = (on: boolean): void => {
		if (doc.adoptedStyleSheets.includes(aside) === on) return;
		doc.adoptedStyleSheets = on ? [...doc.adoptedStyleSheets, aside] : doc.adoptedStyleSheets.filter((sheet) => sheet !== aside);
	};
	const note = (element: Element, text: string): void => {
		if (!noted.has(element)) noted.set(element, element.getAttribute(NOTE));
		element.setAttribute(NOTE, text);
	};

	const leave = (): void => {
		if (hover === null) return;
		if (kept.has(hover)) hover.element.style.pointerEvents = 'none';
		else hover.element.remove();
		hover = null;
	};
	const clear = (): void => {
		leave();
		for (const { element } of kept) element.remove();
		for (const element of [...waiting.keys(), ...added]) element.remove();
		for (const [element, before] of noted) {
			if (before === null) element.removeAttribute(NOTE);
			else element.setAttribute(NOTE, before);
		}
		for (const held of [kept, waiting, added, noted]) held.clear();
		last = null;
		picker.release();
	};

	/** 그 점의 물체. 도구 막대 위이거나 그림이 아직 움직이고 있으면 없다 */
	const look = ({ x, y }: Point): Look | null | 'later' => {
		const mine = new Set<Element>([...waiting.keys(), ...[...kept, ...(hover ? [hover] : [])].map(({ element }) => element)]);
		const top = doc.elementsFromPoint(x, y).find((element) => !mine.has(element));
		const on = top?.closest(TOOL_BAR) ? null : deck.standing();
		const stage = on?.segment.placed.frame.stage;
		const found = on && stage && picker.find(on, x, y);
		if (!on || !stage || !found) return null;
		// 장면의 코드가 물체를 고르게 하려고 제 이름으로 세운 요소다. 그 이름과 자료가 더 많이 말한다. 브라우저는 하이픈이 든 이름을 모르는
		// 태그로 치지 않는다
		const own = top !== undefined && !top.hasAttribute('data-code') && (top instanceof HTMLUnknownElement || top.localName.includes('-'));
		if (found === 'later') {
			void prepare(on, 'prepare');
			return own ? null : found;
		}
		return { on, stage, found, direct: own || (!found.object.named && found.element === top && top?.hasAttribute('data-code')) ? top : null };
	};
	/** 마우스 아래 물체의 자리에 요소를 세운다 */
	const over = (point: Point): Look | null | 'later' => {
		const seen = root.getAttribute(TOOL) === 'select' ? look(point) : null;
		if (seen === null || seen === 'later' || seen.direct) {
			leave();
			return seen;
		}
		const { on, stage, found: { object } } = seen;
		const text = noteOf(object, on);
		// 이름을 붙이지 않은 것은 같은 줄이 그린 것끼리 글이 같을 수 있다. 자리까지 본다
		const key = object.named ? text : text + JSON.stringify(object.rect);
		if (hover?.stage !== stage || hover.key !== key) {
			leave();
			hover = [...kept].find((one) => one.stage === stage && one.key === key) ?? { stage, key, element: build(doc, object.name) };
			if (object.id !== null) hover.element.id = object.id;
			hover.element.setAttribute(NOTE, text);
			if (!hover.element.isConnected) stage.append(hover.element);
		}
		// 도구는 마우스가 놓인 점의 요소를 고르므로 둘레는 늘 그 점까지 닿는다
		const box = stage.getBoundingClientRect();
		const scale = box.width / on.canvas.width;
		const [px, py] = [(point.x - box.x) / scale, (point.y - box.y) / scale];
		const [x, y] = [Math.min(object.rect.x, px), Math.min(object.rect.y, py)];
		fit(hover.element, { x, y, w: Math.max(object.rect.x + object.rect.w, px + 1) - x, h: Math.max(object.rect.y + object.rect.h, py + 1) - y }, on);
		return seen;
	};

	/** 채비하는 사이 누른 자리를 채운다 */
	const fill = (): void => {
		for (const [element, { on, input, point }] of waiting) {
			// 그사이 다음 그림으로 넘겼으면 그 자리에는 다른 물체가 있을 수 있다
			const found = on.segment.input === input ? picker.find(on, point.x, point.y) : null;
			if (found === 'later') {
				// 앞 그림을 채비하는 동안 넘긴 그림을 눌렀다
				void prepare(on, 'prepare');
				continue;
			}
			if (found) {
				if (found.object.id !== null) element.id = found.object.id;
				element.setAttribute(NOTE, noteOf(found.object, on));
				fit(element, found.object.rect, on);
			}
			element.style.pointerEvents = 'none';
			waiting.delete(element);
			added.add(element);
		}
	};
	/** 캔버스에 그린 물체를 찾을 채비를 한다. 마치면 그사이 누르거나 마우스가 멈춘 자리에서 다시 찾는다 */
	const prepare = async (on: ObjectStage | null, how: 'prepare' | 'warm'): Promise<void> => {
		if (preparing || on === null) return;
		preparing = true;
		await picker[how](on);
		preparing = false;
		if (!root.hasAttribute(TOOL)) return;
		fill();
		if (last !== null) over(last);
	};

	// 장면의 코드가 이 도구를 위해 마우스 아래를 스스로 찾기도 한다. 그때 허브가 세운 요소가 맨 앞에 있으면 장면은 없을 때와 다른 답을 내고,
	// 허브는 그 답을 보고 비켜서, 마우스를 움직일 때마다 둘레가 깜빡인다. 그래서 장면이 보기 전에 치웠다가, 장면이 본 뒤에 세운다. 채비하는 동안
	// 누른 자리의 요소는 무대를 다 덮으므로, 도구가 고른 다음에는 다른 것을 누를 수 있게 비켜선다
	const hide = (): void => {
		for (const element of [...waiting.keys(), ...(hover === null ? [] : [hover.element])]) element.style.pointerEvents = 'none';
	};
	const move = (event: PointerEvent): Look | null | 'later' => {
		last = { x: event.clientX, y: event.clientY };
		return over(last);
	};
	const press = (event: PointerEvent): void => {
		if (!root.hasAttribute(TOOL)) return;
		// 자식 없는 캔버스와 svg 는 사각형 도구가 통째로 고르고 그린 사각형을 버린다
		for (const picture of doc.querySelectorAll('canvas, svg')) {
			if (picture.childElementCount > 0) continue;
			const child = doc.createElement('i');
			picture.append(child);
			added.add(child);
		}
		const seen = move(event);
		if (event.button !== 0) return;
		const on = deck.standing();
		const frame = on?.segment.placed.frame;
		if (hover !== null) kept.add(hover);
		else if (seen === 'later' && on && frame) {
			const element = build(doc, '물체');
			waiting.set(element, { on, input: on.segment.input, point: { x: event.clientX, y: event.clientY } });
			element.setAttribute(NOTE, JSON.stringify({ segment: on.id, scene: on.scene }));
			frame.stage.append(element);
			fit(element, { x: 0, y: 0, w: on.canvas.width, h: on.canvas.height }, on);
		} else if (seen !== null && seen !== 'later' && seen.direct) {
			const { direct, found: { object } } = seen;
			// 장면이 제 이름으로 세운 요소에 적어 둔 글은 그대로 보낸다
			if (direct.hasAttribute('data-code') || noted.has(direct) || !direct.hasAttribute(NOTE)) note(direct, noteOf(object, seen.on));
		// 사각형 도구로 두른 요소와, 물체가 없는 자리에서 도구가 고른 요소에는 코드의 줄만 적는다. 먼저 누른 요소의 글은 덮지 않는다
		} else for (const element of frame?.target.querySelectorAll('[data-code]') ?? []) {
			if (!noted.has(element)) note(element, element.getAttribute('data-code') ?? '');
		}
	};
	// 장면의 코드 다음에, 도구보다 먼저 듣는다. 도구는 켜질 때 듣기 시작하므로 꺼져 있는 동안에만 다시 건다. 도구가 꺼져 있으면 속성 하나만
	// 보고 돌아간다
	const listen = (): void => {
		unlisten();
		win.addEventListener('pointermove', move, true);
		win.addEventListener('pointerdown', press, true);
	};
	const unlisten = (): void => {
		win.removeEventListener('pointermove', move, true);
		win.removeEventListener('pointerdown', press, true);
	};
	// 도구가 켜지면 그림을 세우고 바로 채비해 둔다. 꺼지면 바로 거둔다. 남은 요소가 장면이 받을 첫 클릭을 가로채지 않게 한다
	const watch = new MutationObserver(() => {
		const on = root.hasAttribute(TOOL);
		root.toggleAttribute(ANNOTATING, on);
		deck.freeze(on);
		setAside(on);
		if (on) return void prepare(deck.standing(), 'warm');
		clear();
		listen();
	});
	root.toggleAttribute(ANNOTATING, root.hasAttribute(TOOL));
	watch.observe(root, { attributes: true, attributeFilter: [TOOL] });
	win.addEventListener('pointermove', hide, true);
	win.addEventListener('pointerdown', hide, true);
	listen();
	return {
		arrived: () => {
			if (!root.hasAttribute(TOOL)) return listen();
			// 마우스를 둔 채 키로 넘기면 그 아래의 물체가 바뀐다. 알림은 재생이 멈추기 바로 앞에 오므로 그 차례가 끝난 뒤에 본다
			queueMicrotask(() => void prepare(deck.standing(), 'warm'));
		},
		close: () => {
			watch.disconnect();
			root.removeAttribute(ANNOTATING);
			setAside(false);
			unlisten();
			win.removeEventListener('pointermove', hide, true);
			win.removeEventListener('pointerdown', hide, true);
			clear();
		}
	};
}
