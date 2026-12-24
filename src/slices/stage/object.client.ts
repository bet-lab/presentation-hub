// 화면의 한 점에서 그림 속 물체를 찾는다. 장면이 이름을 붙인 것(HTML·SVG 의 data-object, 캔버스의 drawObject 와 objectAt)은 그 이름과 자료로,
// 붙이지 않은 것은 글·그림·사각형 같은 종류로 부른다. 어느 쪽이든 그린 코드의 줄이 함께 간다. HTML 과 SVG 는 빌드가 요소마다 단
// data-code 에 그 줄이 있고, 캔버스는 object-picker.client.ts 가 찾는다. 발표와 그림에는 쓰지 않는다. 고칠 물체를 고를 때만 부른다.
import type { ObjectLabel, SceneObject } from '@presentation-hub/scene-kit/core';
import type { LogicalCanvas } from './canvas.values.ts';
import { codePlace } from './code-line.client.ts';
import type { MountedSceneModule } from './mount.client.ts';
import type { MoveDrawing, Showing } from './move-drawing.client.ts';
import type { CodePlace, FoundObject } from './object.wire.ts';
import type { JsonValue } from './ports.ts';
import type { Segment } from './segment-screen.client.ts';

/** 물체를 고를 그림 한 장. 지금 화면에 선 구간이고, props 는 장면 판으로 옮기기 전에 덱 파일에 적힌 값이다 */
export type ObjectStage = { readonly segment: Segment; readonly id: string; readonly scene: string; readonly props: JsonValue; readonly canvas: LogicalCanvas };
/** 캔버스에서 찾은 것. 둘레는 문서의 CSS px 다. solid 면 그 점을 다 가려 뒤가 보이지 않는다 */
export type CanvasObject = {
	readonly kind: string; readonly text: string | null; readonly label: ObjectLabel | null; readonly box: DOMRect; readonly code: FoundObject['code'];
	readonly solid: boolean;
};
export type Canvases = {
	/** clear 는 그 점에 그린 것이 없어 뒤가 보인다, later 는 채비를 마친 뒤 다시 물어야 한다, unknown 은 무엇인지 가를 수 없다 */
	ask(canvas: HTMLCanvasElement, x: number, y: number): CanvasObject | 'clear' | 'later' | 'unknown';
	/** 2D 로 그린 캔버스인지. 아직 그린 것이 없어 알 수 없으면 false 다 */
	flat(canvas: HTMLCanvasElement): boolean;
	/** 읽으면 비어 있어도 화면에는 그린 것이 보일 수 있는 캔버스인지. later 는 채비를 마친 뒤 다시 물어야 한다 */
	veils(canvas: HTMLCanvasElement): boolean | 'later';
};
/** element 는 그 물체의 요소다. 캔버스에 그린 것에는 요소가 없다. weak 는 뒤나 곁에 보이는 것이 없을 때만 고를 것이다 */
export type Found = { readonly object: FoundObject; readonly element: Element | null; readonly weak?: boolean };

/** 가는 선이나 좁은 틈을 짚으면 이만큼 떨어진 곁의 물체를 고른다(화면 px) */
const NEAR = [0, -4, 4].flatMap((dy) => [0, -4, 4].map((dx) => [dx, dy] as const));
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

const line = (text: string): string => text.trim().replace(/\s+/g, ' ');
/** 견줄 글. 줄이나 낱말마다 나눠 담으면 사이의 빈칸이 사라지기도 하므로 빈칸은 견주지 않는다 */
const squash = (text: string | null): string => (text ?? '').replace(/\s+/g, '');
const short = (text: string): string => (text.length > LONG ? `${text.slice(0, LONG)}…` : text);
export const seen = (element: Element): boolean => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
const step = (key: string | number): string => `/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;

/** 그 정지 자리에 선 구간. 화면에 올리지 못했으면 null 이다 */
export function objectStage(drawing: MoveDrawing, showing: Showing, stop: number): ObjectStage | null {
	const index = showing.timeline.stops[stop]?.segment;
	const plan = index === undefined ? undefined : showing.timeline.segments[index];
	const segment = index === undefined ? undefined : drawing.placed(showing, index);
	return plan && segment ? { segment, id: plan.id, scene: plan.scene, props: plan.props, canvas: showing.plan.canvas } : null;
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

/** 이 글을 적은 덱의 자리들. 여러 줄로 적은 글은 그 한 줄만 같아도 된다 */
function textPlaces(props: JsonValue, text: string | null): readonly string[] {
	const [found, wanted]: [string[], string] = [[], squash(text)];
	const visit = (value: JsonValue, at: string): void => {
		if (typeof value === 'string') {
			if (squash(value) === wanted || value.split('\n').some((row) => squash(row) === wanted)) found.push(at);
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
	return found.length === 1 ? found[0] || null : null;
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

/** 이름 없는 도형의 종류. 입력만 받으려고 둔 투명한 도형은 보이지 않으므로 물체가 아니다. use 의 칠은 가리킨 그림에 있어 여기서 알 수 없다 */
function shape({ localName: name }: SVGElement, { fill, fillOpacity, stroke, strokeOpacity, strokeWidth }: CSSStyleDeclaration): string | null {
	const filled = name !== 'line' && !CLEAR.test(fill) && parseFloat(fillOpacity) > 0;
	const lined = !CLEAR.test(stroke) && parseFloat(strokeOpacity) > 0 && parseFloat(strokeWidth) > 0;
	if (!filled && !lined && name !== 'use') return null;
	return !filled && name === 'path' ? '선' : SHAPES[name] ?? null;
}

/** 뒤가 비치지 않는 바탕색인지. 요소나 그것을 담은 요소가 옅으면 비친다 */
function opaque(element: Element, target: Element): boolean {
	const { backgroundColor } = getComputedStyle(element);
	if (CLEAR.test(backgroundColor) || /^rgba|\//.test(backgroundColor)) return false;
	for (let up: Element | null = element; up && up !== target; up = up.parentElement) if (parseFloat(getComputedStyle(up).opacity) < 1) return false;
	return true;
}

/**
 * 이름 없는 요소가 그 점에 보이는 것의 종류. 상자, 그리고 칠하지 않은 글 상자에서 글자가 없는 자리는 weak 다. 장면의 자리를 다 덮는
 * 상자는 물체가 아니라 바탕이고, 그 색이 불투명하면(cover) 그 뒤에는 보이는 것이 없다
 */
function kind(element: Element, target: Element, x: number, y: number): { readonly name: string; readonly weak: boolean } | 'cover' | null {
	if (element instanceof HTMLImageElement || element.localName === 'image') return { name: '그림', weak: false };
	if (element instanceof HTMLVideoElement) return { name: '영상', weak: false };
	const style = getComputedStyle(element);
	const text = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
	if (element instanceof SVGElement && element.localName !== 'svg') {
		const name = text ? '글' : shape(element, style);
		return name === null ? null : { name, weak: false };
	}
	const painted = style.backgroundImage !== 'none' || !CLEAR.test(style.backgroundColor) ||
		[style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].some((edge) => parseFloat(edge) > 0);
	if (text) return { name: '글', weak: !painted && !onText(element, x, y) };
	const [{ width, height }, whole] = [element.getBoundingClientRect(), target.getBoundingClientRect()];
	if (width >= whole.width - 1 && height >= whole.height - 1) return opaque(element, target) ? 'cover' : null;
	return painted ? { name: BOX, weak: true } : null;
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
function readData(element: Element): Record<string, string> {
	const [data, text] = [writtenData(element), short(line(element.textContent ?? ''))];
	return text === '' ? data : { ...data, text: data.text ?? text };
}

type At = { readonly on: ObjectStage; readonly stage: DOMRect; readonly scale: number };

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
 * 장면이 objectAt 으로 내놓은 물체를 이 캔버스가 그렸다고 볼지. 장면은 어느 캔버스인지 말하지 않는다. 2D 로 그린 것은 허브가 찾으므로, 뒤에
 * 2D 가 아닌 캔버스가 있으면 그쪽이 그린 것이다. clear 는 이 캔버스가 그 점에 그린 것이 없다는 뜻이고 behind 는 뒤에 겹친 캔버스다
 */
function owns(canvas: HTMLCanvasElement, clear: boolean, behind: readonly HTMLCanvasElement[], flat: Canvases['flat']): boolean {
	if (behind.length === 0 || (!clear && !flat(canvas))) return true;
	return behind.every(flat) && !(clear && flat(canvas));
}

/** 그 점에서 맨 앞에 보이는 물체. elements 는 그 점에 겹친 요소로, 앞의 것부터다 */
function atPoint(at: At, canvases: Canvases, x: number, y: number, elements = document.elementsFromPoint(x, y)): Found | null | 'later' | 'unknown' {
	const [{ on, stage, scale }, { ask, flat, veils }] = [at, canvases];
	const { mounted, frame: { target, within: { scale: { value: shrink }, offset } } } = on.segment.placed;
	const inside = (element: Element): boolean => element !== target && target.contains(element) && seen(element);
	const logical = (box: DOMRect): FoundObject['rect'] => {
		const [w, h] = [Math.max(THIN, box.width / scale), Math.max(THIN, box.height / scale)];
		return { x: (box.x + box.width / 2 - stage.x) / scale - w / 2, y: (box.y + box.height / 2 - stage.y) / scale - h / 2, w, h };
	};
	for (const [i, element] of elements.entries()) {
		if (!inside(element)) continue;
		const rest = elements.slice(i + 1);
		const named = element.closest('[data-object]');
		const name = named?.getAttribute('data-object')?.trim();
		if (named && name && target.contains(named)) {
			const [id, from] = [named.getAttribute('data-object-id') || null, deckPlace(on.props, named.getAttribute('data-object-from'))];
			return { element: named, object: { name, id, from, data: readData(named), rect: logical(named.getBoundingClientRect()), code: codeOf(named, target), named: true } };
		}
		if (element instanceof HTMLCanvasElement) {
			let drawn = ask(element, x, y);
			if (drawn === 'later') return drawn;
			const found = typeof drawn === 'string' ? null : { ...drawn, rect: logical(drawn.box) };
			if (found?.label) return labelled({ on, rect: found.rect, code: found.code }, found.label);
			// 장면은 제 px 로 묻고 답한다. 만든 비율을 지켜 줄여 놓은 장면이면 덱의 px 과 다르다
			const given = (dx: number, dy: number): SceneObject | null =>
				offered(mounted, ((x + dx - stage.x) / scale - offset.x) / shrink, ((y + dy - stage.y) / scale - offset.y) / shrink);
			let object = given(0, 0);
			if (drawn === 'clear' && object === null) {
				// 뒤에서 무엇을 찾았으면, 비어 보이는 이 캔버스가 화면에서는 그것을 가렸을지 가려 본다
				const behind = atPoint(at, canvases, x, y, rest);
				const veiled = behind !== null && typeof behind !== 'string' && veils(element);
				if (!veiled) return behind;
				if (veiled === 'later') return veiled;
				drawn = 'unknown';
			}
			// 속을 가를 수 없는 그림에서도 장면이 내놓은 것은 곁까지 살핀다
			if (drawn === 'unknown') for (const [dx, dy] of NEAR) object ??= given(dx, dy);
			if (object && owns(element, drawn === 'clear', rest.filter((one) => one instanceof HTMLCanvasElement).filter(inside), flat)) {
				const { rect } = object;
				const within = { x: rect.x * shrink + offset.x, y: rect.y * shrink + offset.y, w: rect.width * shrink, h: rect.height * shrink };
				return labelled({ on, rect: within, code: codeOf(element, target) }, object);
			}
			if (drawn === 'unknown') return drawn;
			// 이름 없는 것이 옅게 겹쳤으면 비쳐 보이는 물체를 고른다
			if (found === null || (object && !found.solid)) continue;
			const { text, rect, code } = found;
			return {
				element: null,
				object: {
					name: found.kind, id: null, named: false, rect, code, from: textPlace(on.props, text),
					data: text === null ? {} : { text: short(line(text)) }
				}
			};
		}
		const plain = kind(element, target, x, y);
		if (plain === null) continue;
		if (plain === 'cover') return null;
		if (plain.weak && plain.name !== BOX) {
			const behind = atPoint(at, canvases, x, y, rest);
			if (behind !== null && (typeof behind === 'string' || !behind.weak)) return behind;
		}
		const chosen = plain.name === '글' ? paragraph(element, target, on.props) : element;
		// 이름 없이 덱의 자리만 적은 요소도 있다. 적지 않은 글은 덱에서 같은 글을 찾는다
		const from = deckPlace(on.props, chosen.closest('[data-object-from]')?.getAttribute('data-object-from'));
		return {
			element: chosen, weak: plain.weak,
			object: {
				name: plain.name, id: null, named: false, data: readData(chosen), rect: logical(chosen.getBoundingClientRect()), code: codeOf(chosen, target),
				from: from ?? (plain.name === '글' ? textPlace(on.props, chosen.textContent) : null)
			}
		};
	}
	return null;
}

/** 화면의 한 점(문서의 CSS px)에서 맨 앞에 보이는 물체. 숨은 앞뒤 구간은 보지 않는다 */
export function findObject(on: ObjectStage, canvases: Canvases, x: number, y: number): Found | null | 'later' {
	const stage = on.segment.placed.frame.stage.getBoundingClientRect();
	const at = { on, stage, scale: stage.width / on.canvas.width };
	let weak: Found | null = null;
	for (const [i, [dx, dy]] of NEAR.entries()) {
		// 캔버스는 스스로 둘레를 살핀다
		const found = atPoint(at, i === 0 ? canvases : { ...canvases, ask: () => 'clear' }, x + dx, y + dy);
		if (found === 'later') return found;
		if (found === 'unknown' && i === 0) return null;
		if (found === null || found === 'unknown') continue;
		if (!found.weak) return found;
		if (i === 0) weak = found;
	}
	return weak;
}
