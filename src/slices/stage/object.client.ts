// 화면의 한 점에서 그림 속 물체를 찾는다. 장면이 이름을 붙인 것(HTML·SVG 의 data-object, 캔버스의 drawObject 와 objectAt)은 그 이름과 자료로,
// 붙이지 않은 것은 글·그림·사각형 같은 종류로 부른다. 어느 쪽이든 그린 코드의 줄이 함께 간다. HTML 과 SVG 는 빌드가 요소마다 단
// data-code 에 그 줄이 있고, 캔버스는 object-picker.client.ts 가 찾는다. 발표와 그림에는 쓰지 않는다. 고칠 물체를 고를 때만 부른다.
import type { ObjectLabel, SceneObject } from '@presentation-hub/scene-kit/core';
import type { LogicalCanvas } from './canvas.values.ts';
import type { Drawing } from './canvas-record.client.ts';
import { codePlace } from './code-line.client.ts';
import type { MountedSceneModule } from './mount.client.ts';
import type { MoveDrawing, Showing } from './move-drawing.client.ts';
import type { CodePlace, FoundObject } from './object.wire.ts';
import type { JsonValue, SegmentPlanJson } from './ports.ts';
import type { Segment } from './segment-screen.client.ts';

/** 물체를 고를 그림 한 장. 지금 화면에 선 구간이고, props 는 장면 판으로 옮기기 전에 덱 파일에 적힌 값이다 */
export type ObjectStage = {
	readonly links?: SegmentPlanJson['links'];
	readonly segment: Pick<Segment, 'placed' | 'input' | 'media' | 'copy'>;
	readonly id: string; readonly scene: string; readonly props: JsonValue; readonly canvas: LogicalCanvas;
};
/** 캔버스에서 찾은 것. 둘레는 문서의 CSS px 다. solid 면 그 점을 다 가려 뒤가 보이지 않는다 */
export type CanvasObject = {
	readonly kind: string; readonly text: string | null; readonly label: ObjectLabel | null; readonly box: DOMRect; readonly code: FoundObject['code'];
	readonly solid: boolean;
};
/** 두 물음의 later 는 채비를 마친 뒤 다시 물어야 한다, unknown 은 가를 수 없다는 답이다 */
export type Canvases = {
	/** 누른 점이나 그 곁의 한 점에 보이는 것. clear 는 그린 것이 없어 뒤가 보이고, cover 는 바탕만 칠해 뒤가 보이지 않는다 */
	ask(canvas: HTMLCanvasElement, x: number, y: number): CanvasObject | 'clear' | 'cover' | 'later' | 'unknown';
	drawing(canvas: HTMLCanvasElement): Drawing | 'later' | 'unknown';
};
/** element 는 그 물체의 요소다. 캔버스에 그린 것에는 요소가 없다. weak 는 뒤나 곁에 보이는 것이 없을 때만 고를 것이다 */
export type Found = { readonly object: FoundObject; readonly element: Element | null; readonly weak?: boolean };

/** 누른 점에 댈 것이 없으면 이만큼 떨어진 곁까지 살핀다. 가는 선은 꼭 맞게 누르기 어렵다(화면 px) */
export const REACH = 4;
/** 그 곁의 점들. 가까운 것부터다. 격자로 놓으면 1px 보다 가는 가로선과 세로선이 줄 사이로 빠지므로, 조금씩 돌려 가며 고르게 흩는다 */
const spiral = (radius: number, count: number): readonly (readonly [number, number])[] => Array.from({ length: count }, (_, i) => {
	const [far, turn] = [radius * Math.sqrt((i + 0.5) / count), i * Math.PI * (3 - Math.sqrt(5))];
	return [far * Math.cos(turn), far * Math.sin(turn)] as const;
});
const NEAR = spiral(REACH, 48);
/** 터치 반경 탐색에서 모을 최대 후보 수 */
const MAX_CANDIDATES = 6;
/** 이보다 작은 물체를 터치로 누르면 곁의 다른 후보도 함께 살핀다(화면 px) */
const SMALL_TARGET = 28;
/** 선처럼 두께가 없는 물체도 이만큼은 두른다(논리 px) */
const THIN = 8;
const LONG = 200;
/** 부른 자리는 이만큼만 거슬러 적는다 */
export const CALLERS = 3;
const SHAPES: Readonly<Record<string, string>> = {
	rect: '사각형', circle: '원', ellipse: '타원', line: '선', polyline: '선', polygon: '다각형', path: '도형', use: '도형'
};
const BOX = '상자';
const CLEAR = /^(?:none|rgba\(.*, 0\)|.* \/ 0\)|transparent)$/;

/** 칸의 높이나 줄바꿈 자리를 정하려고 넣은 폭 없는 문자는 보이지 않으므로 글로 치지 않는다 */
const visible = (text: string): string => text.replace(/[\u200b\u2060\ufeff]/g, '');
const line = (text: string): string => visible(text).trim().replace(/\s+/g, ' ');
/** 견줄 글. 줄이나 낱말마다 나눠 담으면 사이의 빈칸이 사라지기도 하므로 빈칸은 견주지 않는다 */
const squash = (text: string | null): string => visible(text ?? '').replace(/\s+/g, '');
const short = (text: string): string => (text.length > LONG ? `${text.slice(0, LONG)}…` : text);
export const seen = (element: Element): boolean => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
const step = (key: string | number): string => `/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;

/** 그 정지 자리에 선 구간. 화면에 올리지 못했으면 null 이다 */
export function objectStage(drawing: MoveDrawing, showing: Showing, stop: number): ObjectStage | null {
	const index = showing.timeline.stops[stop]?.segment;
	const plan = index === undefined ? undefined : showing.timeline.segments[index];
	const segment = index === undefined ? undefined : drawing.placed(showing, index);
	return plan && segment ? { segment, id: plan.id, scene: plan.scene, props: plan.props, links: plan.links, canvas: showing.plan.canvas } : null;
}

/** 장면이 적은 자리에 덱의 값이 있으면 그대로 돌려준다. 틀린 자리는 싣지 않는다 */
export function deckPlace(props: JsonValue, from: string | null | undefined): string | null {
	if (!from?.startsWith('/')) return null;
	let value: JsonValue | undefined = props;
	for (const token of from.slice(1).split('/')) {
		if (typeof value !== 'object' || value === null) return null;
		const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
		value = Object.entries(value).find(([name]) => name === key)?.[1];
	}
	return value === undefined ? null : from;
}

/** 이 글을 적은 덱의 자리들과 거기 적힌 대로의 글. 여러 줄로 적은 글은 그 한 줄만 같아도 된다 */
function textPlaces(props: JsonValue, text: string | null): readonly { readonly at: string; readonly written: string }[] {
	const [found, wanted]: [{ readonly at: string; readonly written: string }[], string] = [[], squash(text)];
	const visit = (value: JsonValue, at: string): void => {
		if (typeof value === 'string') {
			const written = [value, ...value.split('\n')].find((row) => squash(row) === wanted);
			if (written !== undefined) found.push({ at, written: line(written) });
		} else if (typeof value === 'object' && value !== null) {
			for (const [key, inner] of Object.entries(value)) visit(inner, at + step(key));
		}
	};
	if (wanted !== '') visit(props, '');
	return found;
}

/** 이 글을 적은 덱의 자리. 같은 글이 여러 곳에 있으면 어느 것인지 모르므로 말하지 않는다 */
export function textPlace(props: JsonValue, text: string | null): string | null {
	const found = textPlaces(props, text);
	return found.length === 1 ? found[0].at || null : null;
}

/**
 * 화면의 글을 읽히는 대로 옮긴 것. 글자나 줄마다 나눠 담은 요소의 글은 사이에 빈칸이 끼거나 빠지므로, 덱에 같은 글이 있으면 거기 적힌 대로
 * 옮긴다. 적은 자리마다 띄어쓰기가 다르면 어느 쪽인지 모르므로 화면의 글을 그대로 둔다
 */
export function readText(props: JsonValue, text: string | null): string {
	const [written, ...others] = new Set(textPlaces(props, text).map((place) => place.written));
	return written !== undefined && others.length === 0 ? written : line(text ?? '');
}

/** 글자가 있는 자리인지. 줄 사이도 글로 치도록 반 줄까지 넓혀 본다 */
function onText(element: Element, x: number, y: number): boolean {
	const range = element.ownerDocument.createRange();
	range.selectNodeContents(element);
	return [...range.getClientRects()].some(({ left, top, right, bottom, width, height }) => {
		const reach = Math.min(width, height) / 2;
		return x >= left - reach && x <= right + reach && y >= top - reach && y <= bottom + reach;
	});
}

type Kind = { readonly name: string; readonly hollow: boolean };

/**
 * 이름 없는 도형의 종류. 입력만 받으려고 둔 투명한 도형은 보이지 않으므로 물체가 아니다. 선만 보이는 도형도 투명한 색으로 칠해 두었으면 빈
 * 안쪽이 눌린다. use 의 칠은 가리킨 그림에 있어 여기서 알 수 없다
 */
function shape(element: SVGElement, { fill, fillOpacity, stroke, strokeOpacity, strokeWidth }: CSSStyleDeclaration, x: number, y: number): Kind | null {
	const { localName } = element;
	const inside = localName !== 'line' && fill !== 'none';
	const filled = inside && !CLEAR.test(fill) && parseFloat(fillOpacity) > 0;
	const lined = !CLEAR.test(stroke) && parseFloat(strokeOpacity) > 0 && parseFloat(strokeWidth) > 0;
	if (!filled && !lined && localName !== 'use') return null;
	const name = !filled && localName === 'path' ? '선' : SHAPES[localName];
	if (!name) return null;
	const hollow = inside && !filled && element instanceof SVGGeometryElement &&
		!element.isPointInStroke(new DOMPoint(x, y).matrixTransform(element.getScreenCTM()?.inverse()));
	return { name, hollow };
}

/** 뒤가 비치지 않게 칠한 바탕인지. 그림을 깐 바탕은 비치는 자리가 있는지 알 수 없어 가린 것으로 친다. 요소나 그것을 담은 요소가 옅으면 비친다 */
function opaque(element: Element, target: Element): boolean {
	const { backgroundColor, backgroundImage } = getComputedStyle(element);
	// 반투명한 색은 rgba( 나 / 로 적힌다. 주소에 든 / 는 색이 아니다
	const solid = (paint: string): boolean => !CLEAR.test(paint) && !/rgba\(|\//.test(paint.replace(/url\(".*?"\)/g, ''));
	if (!solid(backgroundColor) && !solid(backgroundImage)) return false;
	for (let up: Element | null = element; up && up !== target; up = up.parentElement) if (parseFloat(getComputedStyle(up).opacity) < 1) return false;
	return true;
}

/**
 * 이름 없는 요소가 그 점에 보이는 것의 종류. 요소는 보여도 그 점에는 칠한 것이 없으면 hollow 다. 글 상자에서 글자가 없는 자리와 테두리만 있는
 * 상자의 안쪽이 그렇다. 장면의 자리를 다 덮는 상자는 물체가 아니라 바탕이고, 불투명하면(cover) 그 뒤에는 보이는 것이 없다
 */
function kind(element: Element, target: Element, x: number, y: number): Kind | 'cover' | null {
	if (element instanceof HTMLImageElement || element.localName === 'image') return { name: '그림', hollow: false };
	if (element instanceof HTMLVideoElement) return { name: '영상', hollow: false };
	const style = getComputedStyle(element);
	// 캔버스 요소에 적은 글은 캔버스를 그리지 못할 때만 보인다
	const text = !(element instanceof HTMLCanvasElement) && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
	if (element instanceof SVGElement && element.localName !== 'svg') return text ? { name: '글', hollow: false } : shape(element, style, x, y);
	const filled = style.backgroundImage !== 'none' || !CLEAR.test(style.backgroundColor);
	const edges = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].map(parseFloat);
	const painted = filled || edges.some((edge) => edge > 0);
	if (text) return { name: '글', hollow: !painted && !onText(element, x, y) };
	const [box, whole] = [element.getBoundingClientRect(), target.getBoundingClientRect()];
	if (box.width >= whole.width - 1 && box.height >= whole.height - 1) return opaque(element, target) ? 'cover' : null;
	if (!painted) return null;
	const shrink = element instanceof HTMLElement ? box.width / element.offsetWidth : 1;
	const [top, right, bottom, left] = edges.map((edge) => edge * shrink);
	const inner = x > box.left + left && x < box.right - right && y > box.top + top && y < box.bottom - bottom;
	const [width, length] = [box.width, box.height].sort((p, q) => p - q);
	return { name: width <= REACH && length > THIN ? '선' : BOX, hollow: !filled && inner };
}

/**
 * 글 속에 코드로 넣은 조각(굵은 글씨, 수식)은 그 글을 담은 요소로 고른다. 덱의 글 하나를 줄이나 낱말, 글자마다 나눠 담았으면 그 글을 모두
 * 담은 가장 안쪽 요소로 고른다
 */
export function paragraph(element: Element, target: Element, props: JsonValue): Element {
	let holder = element;
	while (holder instanceof HTMLElement && !holder.hasAttribute('data-code') && getComputedStyle(holder).display.startsWith('inline') &&
		holder.parentElement && holder.parentElement !== target) holder = holder.parentElement;
	let text = squash(holder.textContent);
	for (let up = holder.parentElement; up && up !== target; up = up.parentElement) {
		const whole = squash(up.textContent);
		if (whole !== text && textPlaces(props, whole).length > 0) [holder, text] = [up, whole];
	}
	return holder;
}

/** 이 요소를 적은 줄. 장면이 코드로 만든 요소에는 줄이 없으므로 그것을 담은 요소의 줄을 쓰고 차례는 세지 않는다 */
function codeOf(element: Element, target: HTMLElement): FoundObject['code'] {
	const holder = element.closest('[data-code]');
	const mark = holder?.getAttribute('data-code') ?? '';
	const place = codePlace(mark);
	if (!holder || !place || !target.contains(holder)) return null;
	const by: CodePlace[] = [];
	for (let up = holder.parentElement; up && target.contains(up) && by.length < CALLERS; up = up.parentElement) {
		const outer = codePlace(up.getAttribute('data-code') ?? '');
		if (outer && outer.file !== (by.at(-1) ?? place).file) by.push(outer);
	}
	const same = holder === element ? [...target.querySelectorAll(`[data-code="${CSS.escape(mark)}"]`)] : [];
	return { ...place, nth: same.length > 1 ? same.indexOf(element) + 1 : null, of: same.length > 1 ? same.length : null, by };
}

/** 이름표에 적은 자료를 싣는 꼴 */
export const labelData = (data: Readonly<Record<string, unknown>>): Record<string, string> =>
	Object.fromEntries(Object.entries(data).map(([key, value]) => [key, short(line(String(value)))]));

/** data-object-<이름> 에 적은 자료 */
export const writtenData = (element: Element): Record<string, string> => labelData(Object.fromEntries([...element.attributes].flatMap(({ name, value }) =>
	(name.startsWith('data-object-') && name !== 'data-object-id' && name !== 'data-object-from' ? [[name.slice('data-object-'.length), value]] : []))));

/** 요소에 적은 자료. 글을 품은 물체는 그 글도 싣는다 */
function readData(element: Element, props: JsonValue): Record<string, string> {
	const [data, text] = [writtenData(element), short(readText(props, element.textContent))];
	return text === '' ? data : { ...data, text: data.text ?? text };
}

/** 이름표를 붙여 그린 물체 */
const labelled = ({ on, rect, code }: { on: ObjectStage; rect: FoundObject['rect']; code: FoundObject['code'] }, { name, id, data = {}, from }: ObjectLabel): Found => ({
	element: null,
	object: {
		name, id: id === undefined ? null : String(id), named: true, rect, code, from: deckPlace(on.props, from), data: labelData(data)
	}
});

/** 장면이 내놓은 물체. 장면이 던지면 내놓지 않은 것으로 친다. 물음의 답은 끊기지 않고, 잘못은 장면 검사가 알린다 */
function offered(mounted: MountedSceneModule, x: number, y: number): SceneObject | null {
	try {
		return mounted.objectAt?.(x, y) ?? null;
	} catch {
		return null;
	}
}

/**
 * 장면이 objectAt 으로 내놓은 물체를 그렸을 캔버스. all 은 그 점에 겹친 캔버스로, 앞의 것부터다. 장면은 어느 캔버스인지 말하지 않는다. 2D 로
 * 그린 것은 허브가 스스로 찾으므로 2D 가 아닌 것이 먼저고, 그 점에 그린 것이 없는 캔버스는 뺀다. 그래도 여럿이면 맨 앞의 것으로 치되(sure 가
 * 아니다) 줄은 말하지 않는다
 */
function painter(all: readonly HTMLCanvasElement[], { ask, drawing }: Canvases, x: number, y: number): { readonly canvas: HTMLCanvasElement; readonly sure: boolean } | 'later' {
	if (all.length === 1) return { canvas: all[0], sure: true };
	const each = all.map((canvas) => ({ canvas, way: drawing(canvas) }));
	if (each.some(({ way }) => way === 'later')) return 'later';
	const shows = ({ canvas, way }: typeof each[number]): boolean => way === 'fades' || way === 'unknown' || ask(canvas, x, y) !== 'clear';
	const deep = each.filter(({ way }) => way !== '2d' && way !== 'none');
	const [first, ...more] = deep.some(shows) ? deep.filter(shows) : deep;
	return first ? { canvas: first.canvas, sure: more.length === 0 } : { canvas: (each.find(shows) ?? each[0]).canvas, sure: true };
}

const once = <T>(make: () => T): (() => T) => {
	let made: { readonly value: T } | null = null;
	return () => (made ??= { value: make() }).value;
};

type At = { readonly on: ObjectStage; readonly canvases: Canvases; readonly stage: DOMRect; readonly scale: number };
/** 한 점에서 얻은 답. unknown 은 그 점에 보이는 것이 무엇인지 가를 수 없다는 뜻이다 */
type Answer = Found | null | 'later' | 'unknown';

/** 같은 후보를 한 번만 모으기 위한 열쇠 */
function candidateKey({ object: { name, id, from, data, rect, code, named } }: Found): string {
	return named ? JSON.stringify([name, id, from, data]) : JSON.stringify([name, rect, code, data]);
}

/**
 * 한 점(x, y)에서 보이는 물체를 찾는다. elementsFromPoint·캔버스 조회·objectAt 은 한 번만 실행한다.
 * collectAll 이 거짓이면 맨 앞 하나(top)만, 참이면 겹친 후보 전체(all)까지 모은다.
 */
function pointHits({ on, canvases, stage, scale }: At, x: number, y: number, collectAll: boolean): { readonly top: Answer; readonly all: readonly Found[] } {
	const { mounted, frame: { target, within: { scale: { value: shrink }, offset } } } = on.segment.placed;
	const elements = document.elementsFromPoint(x, y).filter((element) => element !== target && target.contains(element) && seen(element));
	const logical = (box: DOMRect): FoundObject['rect'] => {
		const [w, h] = [Math.max(THIN, box.width / scale), Math.max(THIN, box.height / scale)];
		return { x: (box.x + box.width / 2 - stage.x) / scale - w / 2, y: (box.y + box.height / 2 - stage.y) / scale - h / 2, w, h };
	};
	const asked = new Map<HTMLCanvasElement, ReturnType<Canvases['ask']>>();
	const askCanvas = (canvas: HTMLCanvasElement): ReturnType<Canvases['ask']> => {
		const hit = asked.get(canvas);
		if (hit !== undefined) return hit;
		const next = canvases.ask(canvas, x, y);
		asked.set(canvas, next);
		return next;
	};
	// 장면은 제 px 로 묻고 답한다. 만든 비율을 지켜 줄여 놓은 장면이면 덱의 px 과 다르다
	const given = once(() => {
		const object = offered(mounted, ((x - stage.x) / scale - offset.x) / shrink, ((y - stage.y) / scale - offset.y) / shrink);
		if (object === null) return null;
		const by = painter(elements.filter((element) => element instanceof HTMLCanvasElement), { ask: (canvas) => askCanvas(canvas), drawing: canvases.drawing }, x, y);
		return by === 'later' ? by : { ...by, object };
	});
	const namedHit = (element: Element): Found | null => {
		const named = element.closest('[data-object]');
		const name = named?.getAttribute('data-object')?.trim();
		if (!named || !name || !target.contains(named)) return null;
		const [id, place] = [named.getAttribute('data-object-id') || null, deckPlace(on.props, named.getAttribute('data-object-from'))];
		return { element: named, object: { name, id, from: place, data: readData(named, on.props), rect: logical(named.getBoundingClientRect()), code: codeOf(named, target), named: true } };
	};
	const plainHit = (element: Element, look: Kind): Found => {
		const chosen = look.name === '글' ? paragraph(element, target, on.props) : element;
		// 이름 없이 덱의 자리만 적은 요소도 있다. 적지 않은 글은 덱에서 같은 글을 찾는다
		const place = deckPlace(on.props, chosen.closest('[data-object-from]')?.getAttribute('data-object-from'));
		return {
			element: chosen, weak: look.hollow || look.name === BOX,
			object: {
				name: look.name, id: null, named: false, data: readData(chosen, on.props), rect: logical(chosen.getBoundingClientRect()), code: codeOf(chosen, target),
				from: place ?? (look.name === '글' ? textPlace(on.props, chosen.textContent) : null)
			}
		};
	};
	const canvasPlainHit = (drawn: CanvasObject): Found => ({
		element: null,
		object: {
			name: drawn.kind, id: null, named: false, rect: logical(drawn.box), code: drawn.code, from: textPlace(on.props, drawn.text),
			data: drawn.text === null ? {} : { text: short(readText(on.props, drawn.text)) }
		}
	});
	const offeredHit = (element: HTMLCanvasElement): Found | null | 'later' => {
		const told = given();
		if (told === 'later') return told;
		if (told?.canvas !== element) return null;
		const { object, object: { rect }, sure } = told;
		const within = { x: rect.x * shrink + offset.x, y: rect.y * shrink + offset.y, w: rect.width * shrink, h: rect.height * shrink };
		return labelled({ on, rect: within, code: sure ? codeOf(element, target) : null }, object);
	};

	/** 앞에서 i 번째 요소와 그 뒤에서 보이는 것 */
	const from = (i: number): Answer => {
		if (i === elements.length) return null;
		const element = elements[i];
		const behind = (): Answer => from(i + 1);
		const named = namedHit(element);
		if (named !== null) return named;
		const plain = (): Answer => {
			const look = kind(element, target, x, y);
			if (look === 'cover') return null;
			const under = look === null || look.hollow ? behind() : null;
			if (look === null || typeof under === 'string' || (under && !under.weak)) return under;
			return plainHit(element, look);
		};
		if (!(element instanceof HTMLCanvasElement)) return plain();

		const drawn = askCanvas(element);
		if (drawn === 'later') return drawn;
		if (typeof drawn !== 'string' && drawn.label) return labelled({ on, rect: logical(drawn.box), code: drawn.code }, drawn.label);
		const told = offeredHit(element);
		if (told === 'later' || told !== null) return told;
		if (drawn === 'cover') return null;
		if (drawn === 'unknown') return drawn;
		if (drawn === 'clear') {
			const under = plain();
			if (under === null || typeof under === 'string') return under;
			// 읽으면 비어 있는 캔버스가 화면에서는 그것을 가렸을 수 있다
			const way = canvases.drawing(element);
			return way === 'later' ? way : way === 'fades' || way === 'unknown' ? 'unknown' : under;
		}
		// 이름 없는 것이 옅게 겹쳤으면 비쳐 보이는 이름 붙인 물체를 고른다. 캔버스 요소에 불투명한 바탕을 주었으면 비치지 않는다
		const under = drawn.solid || opaque(element, target) ? null : behind();
		if (under === 'later' || (under && under !== 'unknown' && under.object.named)) return under;
		return canvasPlainHit(drawn);
	};

	const top = from(0);
	if (!collectAll || top === 'later' || top === 'unknown') {
		return { top, all: top !== null && typeof top !== 'string' ? [top] : [] };
	}
	const list: Found[] = [];
	const keys = new Set<string>();
	const add = (one: Found | null): void => {
		if (one === null) return;
		const key = candidateKey(one);
		if (keys.has(key)) return;
		keys.add(key);
		list.push(one);
	};
	add(top);
	if (elements.length <= 1) return { top, all: list };
	// 맨 앞이 이름 붙인 물체면 그 뒤에 겹친 다른 이름 붙인 물체만 모은다(차트 점 뒤의 선·격자까지 섞지 않는다)
	const onlyNamed = top?.object.named === true;
	for (const element of elements) {
		const named = namedHit(element);
		if (named !== null) {
			add(named);
			continue;
		}
		if (element instanceof HTMLCanvasElement) {
			const drawn = askCanvas(element);
			if (drawn === 'later') return { top: 'later', all: [] };
			if (typeof drawn !== 'string' && drawn.label) add(labelled({ on, rect: logical(drawn.box), code: drawn.code }, drawn.label));
			const told = offeredHit(element);
			if (told === 'later') return { top: 'later', all: [] };
			add(told);
			if (drawn === 'cover') break;
			if (!onlyNamed && typeof drawn !== 'string' && !drawn.label) add(canvasPlainHit(drawn));
			if (typeof drawn !== 'string' && (drawn.solid || opaque(element, target))) break;
			continue;
		}
		const look = kind(element, target, x, y);
		if (look === 'cover') break;
		if (onlyNamed || look === null || look.hollow || look.name === BOX) continue;
		add(plainHit(element, look));
	}
	return { top, all: list };
}

/** 그 점에서 맨 앞에 보이는 물체 */
const atPoint = (at: At, x: number, y: number): Answer => pointHits(at, x, y, false).top;

/** 그 점에서 겹쳐 보이는 모든 후보 물체(앞에서 뒤 차례) */
const atPointAll = (at: At, x: number, y: number): readonly Found[] | 'later' | 'unknown' => {
	const { top, all } = pointHits(at, x, y, true);
	return top === 'later' || top === 'unknown' ? top : all;
};

/** 화면의 한 점(문서의 CSS px)에서 맨 앞에 보이는 물체. 그 점에 댈 것이 없으면 곁에서 가장 가까운 것이다. 숨은 앞뒤 구간은 보지 않는다 */
export function findObject(on: ObjectStage, canvases: Canvases, x: number, y: number): Found | null | 'later' {
	const stage = on.segment.placed.frame.stage.getBoundingClientRect();
	const at = { on, canvases, stage, scale: stage.width / on.canvas.width };
	const here = atPoint(at, x, y);
	if (here === 'later' || (here && here !== 'unknown' && !here.weak)) return here;
	for (const [dx, dy] of NEAR) {
		const near = atPoint(at, x + dx, y + dy);
		if (near === 'later') return near;
		if (near && near !== 'unknown' && !near.weak) return near;
	}
	return here === 'unknown' ? null : here;
}

/**
 * 화면의 한 점(문서의 CSS px)에서 겹치거나 가까이 있는 후보 물체 목록(맨 앞·가장 가까운 차례).
 * reach 를 REACH 보다 넓히면(터치) 작은 물체나 빈 점 둘레의 가까운 후보도 함께 모은다.
 */
export function findObjects(on: ObjectStage, canvases: Canvases, x: number, y: number, reach = REACH): readonly Found[] | 'later' {
	const stage = on.segment.placed.frame.stage.getBoundingClientRect();
	const at = { on, canvases, stage, scale: stage.width / on.canvas.width };
	const here = atPointAll(at, x, y);
	if (here === 'later') return here;
	const strong = here === 'unknown' ? [] : here.filter((one) => !one.weak);
	const weak = here === 'unknown' ? [] : here.filter((one) => one.weak);
	if (reach <= REACH) {
		if (strong.length > 0) return strong;
		for (const [dx, dy] of NEAR) {
			const near = atPointAll(at, x + dx, y + dy);
			if (near === 'later') return near;
			if (near === 'unknown') continue;
			const hit = near.filter((one) => !one.weak);
			if (hit.length > 0) return hit;
		}
		return weak.length > 0 ? [weak[0]] : [];
	}
	// 큰 대상을 정확히 눌렀으면 주변의 다른 대상을 끌어들이지 않는다
	if (strong.length > 0 && strong.every(({ object: { rect } }) => rect.w * at.scale > SMALL_TARGET && rect.h * at.scale > SMALL_TARGET)) {
		return strong;
	}
	const gathered = new Map<string, { readonly found: Found; readonly dist: number; readonly order: number }>();
	let order = 0;
	const put = (items: readonly Found[], dist: number): void => {
		for (const found of items) {
			const key = candidateKey(found);
			const prev = gathered.get(key);
			if (prev === undefined || dist < prev.dist) gathered.set(key, { found, dist, order: prev?.order ?? order++ });
		}
	};
	put(strong, 0);
	for (const [dx, dy] of spiral(reach, 64)) {
		const near = atPointAll(at, x + dx, y + dy);
		if (near === 'later') return near;
		if (near === 'unknown') continue;
		const hit = near.filter((one) => !one.weak);
		if (hit.length > 0) put(hit, Math.hypot(dx, dy));
	}
	if (gathered.size === 0) return weak.length > 0 ? [weak[0]] : [];
	const rows = [...gathered.values()].toSorted((a, b) => a.dist - b.dist || a.order - b.order);
	const named = rows.filter(({ found }) => found.object.named);
	return (named.length > 0 ? named : rows).slice(0, MAX_CANDIDATES).map(({ found }) => found);
}
