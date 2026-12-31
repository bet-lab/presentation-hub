import type { BoxJson, LettersJson, ShiftJson } from './element-tool.wire.ts';
import type { StageFrame } from './mount.client.ts';
import { isInline, lineBoxOf, ownFamilyName, selfAlignOf, type SelfAlign } from './overlay.client.ts';
import {
	contentTexts, hasOwnText, leavesOf, readScreen, textKeys, valueAt, type ScreenReading, type Seen, type TextKeys
} from './overlay-find.client.ts';
import type { SceneProps } from './scene-input.values.ts';

// 무대의 요소를 고르고 잰다. 자리와 길이는 장면이 받는 캔버스의 px 로 낸다.

// ---------- 고를 수 있는 요소 ----------

type Choice = { readonly element: Element; readonly picture: boolean };

/** 화면을 한 번 읽은 것. 장면이 요소나 글을 바꾸기 전까지 쓴다 */
export type Sight = {
	readonly screen: ScreenReading;
	/** 글 덩어리와 그림. 문서 차례다 */
	readonly choices: readonly Choice[];
	seenOf(element: Element | null): Seen | null;
	/** 묶음이나 그림이 아니라 글 하나를 보이는 요소인지. 장면이 쪼개 그린 글도 온 글을 담은 요소는 글이다 */
	isText(seen: Seen): boolean;
	/** 요소가 보이는 글. 묶음이면 안의 글을 빈칸으로 잇는다 */
	wordsOf(seen: Seen): string;
	/** 글 조각이 든 글 덩어리 */
	wholeOf(piece: Element): Element;
};

const PICTURES = 'img, video, canvas, svg';

/** 글 속에 놓인 조각인지. SVG 의 글은 안의 요소가 모두 그 글의 조각이다 */
const isInText = (element: Element, outer: Seen): boolean =>
	outer.element instanceof SVGElement ? /^(?:text|tspan|textpath)$/.test(outer.tag) : getComputedStyle(element).display.startsWith('inline');

export function readSight(target: Element, props: SceneProps): Sight {
	const screen = readScreen(target);
	const seen = new Map(screen.all.map((one) => [one.element, one]));
	const seenOf = (element: Element | null): Seen | null => (element === null ? null : seen.get(element) ?? null);
	const content = contentTexts(leavesOf(props.entries).filter((leaf) => !leaf.isNumber));
	const keys = new Map<Seen, TextKeys>();
	const keysOf = (one: Seen): TextKeys => {
		const known = keys.get(one) ?? textKeys(one.full, one.spaced);
		keys.set(one, known);
		return known;
	};

	/** 장면이 이 요소에 글이나 수 하나의 칸을 적어 두었는지 */
	const isField = (one: Seen): boolean => one.declares && one.from !== null && /^(?:string|number)$/.test(typeof valueAt(props, one.from));

	/** 글 조각이 든 글 덩어리. 장면이 자리를 적은 요소는 조각이어도 그대로 고른다 */
	const chunkOf = (piece: Seen): Seen => {
		let chunk = piece;
		for (let at = piece; !at.declares; ) {
			const outer = seenOf(at.element.parentElement);
			if (outer === null || !isInText(at.element, outer)) break;
			// SVG 의 글은 조각만으로 이루어져도 온 글이 한 덩어리다. 조각에는 옮긴 자리가 걸리지 않는다
			if (hasOwnText(outer) || outer.element instanceof SVGElement) chunk = outer;
			at = outer;
		}
		// 장면이 한 글을 낱말이나 글자로 쪼개 그렸으면 온 글을 담은 요소다
		for (let at = chunk; !at.declares; ) {
			const outer = seenOf(at.element.parentElement);
			if (outer === null) break;
			if (isField(outer) || content.showsOther(keysOf(outer), keysOf(chunk).full)) return outer;
			at = outer;
		}
		return chunk;
	};

	const choices = new Map<Element, Choice>();
	for (const one of screen.all) {
		const { element } = one;
		if (element.matches(PICTURES) && element.parentElement?.closest('svg') == null) choices.set(element, { element, picture: true });
		else if (hasOwnText(one)) {
			const chunk = chunkOf(one).element;
			if (!choices.has(chunk)) choices.set(chunk, { element: chunk, picture: false });
		}
	}
	const isText = (one: Seen): boolean => hasOwnText(one) || choices.get(one.element)?.picture === false;
	const wordsOf = (one: Seen): string =>
		(isText(one) ? one.full : one.children.map(wordsOf).filter((text) => text !== '').join(' ')).replace(/\s+/g, ' ').trim();
	const wholeOf = (piece: Element): Element => {
		for (let at: Element | null = piece; at !== null && at !== target; at = at.parentElement) if (choices.get(at)?.picture === false) return at;
		return piece;
	};
	return { screen, choices: [...choices.values()], seenOf, isText, wordsOf, wholeOf };
}

// ---------- 재기 ----------

const hundredths = (value: number): number => Math.round(value * 100) / 100;

/** 화면이 그대로인 동안 쓰는 자. 창의 px 를 장면의 캔버스로 바꾸고, 요소마다 보이는지를 한 번만 읽는다 */
export type Ruler = {
	boxOf(place: Element | DOMRect): BoxJson;
	/** 요소가 보이는지. 조상까지 곱한 불투명도가 5% 아래이면 보이지 않는 것이다 */
	isShown(element: Element): boolean;
	/** 요소에 건 폭 1 이 캔버스의 몇 px 인지 */
	unitOf(element: Element): number;
	/** 요소에 건 옮긴 자리의 가로 1 과 세로 1 이 캔버스에서 옮기는 거리. 옮겨지지 않는 요소면 null 이다 */
	shiftOf(element: Element): ShiftJson | null;
};

export function createRuler({ target, scene }: StageFrame): Ruler {
	const area = target.getBoundingClientRect();
	const scale = area.width / scene.width;
	const opacities = new Map<Element, number>();
	const opacityOf = (element: Element): number => {
		const known = opacities.get(element);
		if (known !== undefined) return known;
		const css = getComputedStyle(element);
		const outer = element.parentElement;
		const opacity = css.display === 'none' ? 0 : Number(css.opacity) * (outer === null || outer === target ? 1 : opacityOf(outer));
		opacities.set(element, opacity);
		return opacity;
	};
	return {
		boxOf: (place) => {
			const { left, top, width, height } = place instanceof Element ? place.getBoundingClientRect() : place;
			return {
				x: hundredths((left - area.left) / scale), y: hundredths((top - area.top) / scale), w: hundredths(width / scale), h: hundredths(height / scale)
			};
		},
		isShown: (element) => opacityOf(element) >= 0.05 && getComputedStyle(element).visibility === 'visible',
		unitOf: (element) => {
			let unit = 1;
			for (let at = element.parentElement; at !== null && at !== target; at = at.parentElement) {
				const inner = at instanceof SVGGraphicsElement ? at.getScreenCTM() : null;
				if (inner !== null) return thousandths(unit * Math.hypot(inner.a, inner.b) / scale);
				unit *= stretchOf(at);
			}
			return thousandths(unit);
		},
		shiftOf: (element) => trying(element, (wear) => {
			// 값을 걸 때와 같은 상자다(overlay.client.ts). 글 속의 조각은 상자가 아니라 옮겨지지 않는다
			const boxed = isInline(element) ? 'display:inline-block!important;' : '';
			const move = (x: number, y: number): DOMRect => {
				wear(`${boxed}translate:${x}px ${y}px!important`);
				return element.getBoundingClientRect();
			};
			const start = move(0, 0);
			const [x, y] = [move(TRIAL, 0), move(0, TRIAL)].map(({ left, top }): [number, number] =>
				[tenThousandths((left - start.left) / scale / TRIAL), tenThousandths((top - start.top) / scale / TRIAL)]);
			return x && y && x[0] * y[1] !== x[1] * y[0] ? { x, y } : null;
		})
	};
}

/** 옮긴 거리를 재려고 걸어 보는 자리(px). 원근이 있는 장면에서는 멀리 옮길수록 거리가 고르지 않다 */
const TRIAL = 10;

/**
 * 요소에 스타일을 잠깐 걸어 가며 읽고, 끝나면 인라인 스타일을 되돌린다. 돌리거나 기울인 묶음에서는 값의 가로가 화면의 가로가 아니라서 실제로 옮겨
 * 보아야 안다. 한 차례 안에서 끝나 화면에는 보이지 않는다
 */
export function trying<T>(element: Element, read: (wear: (style: string) => void) => T): T {
	const written = element.getAttribute('style');
	// 전환은 길이만 없앤다. 전환할 속성을 바꾸면 돌던 전환이 끊긴다
	const still = `${written ?? ''};transition-duration:0s!important;transition-delay:0s!important`;
	const wear = (style: string): void => element.setAttribute('style', `${still};${style}`);
	try {
		return read(wear);
	} finally {
		// 건 스타일을 걷은 채로 계산해 둔 뒤에 전환을 돌려준다. 함께 걷으면 그 차이만큼 전환이 시작된다
		wear('');
		void element.getBoundingClientRect();
		if (written === null) element.removeAttribute('style');
		else element.setAttribute('style', written);
	}
}

const thousandths = (value: number): number => Math.round(value * 1000) / 1000;
const tenThousandths = (value: number): number => Math.round(value * 10000) / 10000;

/** 장면이 요소를 키우거나 줄여 놓은 배율 */
function stretchOf(element: Element): number {
	const { transform, scale } = getComputedStyle(element);
	const [, a = '1', b = '0'] = /^matrix(?:3d)?\(([^,]+),([^,]+)/.exec(transform) ?? [];
	return Math.hypot(Number(a), Number(b)) * (Number.parseFloat(scale) || 1);
}

export const isEmpty = ({ w, h }: BoxJson): boolean => w === 0 || h === 0;

/** 누른 자리의 요소. 2px 안에 든 것 가운데 글이 먼저이고, 그다음은 작은 상자다. 크기까지 같으면 위에 그린 것이다 */
export function elementAt({ choices }: Sight, ruler: Ruler, point: { readonly x: number; readonly y: number }): Element | null {
	const near = choices.flatMap(({ element, picture }) => {
		const box = ruler.boxOf(element);
		const { x, y, w, h } = box;
		const inside = point.x >= x - 2 && point.x <= x + w + 2 && point.y >= y - 2 && point.y <= y + h + 2;
		return inside && !isEmpty(box) ? [{ element, picture, area: w * h }] : [];
	});
	near.reverse().sort((a, b) => Number(a.picture) - Number(b.picture) || a.area - b.area);
	return near.find(({ element }) => ruler.isShown(element))?.element ?? null;
}

/** 바로 위 묶음. 크기가 같은 껍데기와 상자가 없는 요소는 건너뛴다 */
export function groupOf(target: Element, ruler: Ruler, element: Element): Element | null {
	const own = ruler.boxOf(element);
	for (let at = element.parentElement; at !== null && at !== target; at = at.parentElement) {
		const box = ruler.boxOf(at);
		if (!isEmpty(box) && (Math.abs(box.w - own.w) > 1 || Math.abs(box.h - own.h) > 1)) return at;
	}
	return null;
}

const NAMES: ReadonlyMap<string, string> = new Map(Object.entries({
	h1: '제목', h2: '제목', h3: '소제목', h4: '소제목', p: '글', li: '목록 항목', ul: '목록', ol: '목록', figcaption: '설명 글', img: '그림', canvas: '그림',
	video: '영상', svg: '도형', text: '도형 안의 글', td: '표의 칸', th: '표의 머리 칸', table: '표', figure: '그림 그룹'
}));

export const nameOf = ({ isText }: Sight, seen: Seen): string => NAMES.get(seen.tag) ?? (isText(seen) ? '글' : '그룹');

/** 글자 값을 읽을 요소. 묶음이면 그 안의 보이는 첫 글이다 */
export function firstText(seen: Seen, ruler: Ruler): Element | null {
	if (hasOwnText(seen) && ruler.isShown(seen.element) && !isEmpty(ruler.boxOf(seen.element))) return seen.element;
	for (const child of seen.children) {
		const found = firstText(child, ruler);
		if (found !== null) return found;
	}
	return null;
}

/** 상자가 부모 안에서 놓인 쪽이 곧 글이 놓인 쪽이면 그 쪽. 상자 안에 줄이 움직일 자리가 있으면 null 이고, 그때는 글의 정렬이 그 쪽이다 */
function sideOf(element: Element, target: Element, ruler: Ruler): SelfAlign['side'] | null {
	const box = isInline(element) ? lineBoxOf(element, target) : element;
	const self = box && selfAlignOf(box);
	if (box === null || self === null) return null;
	const hasRoom = trying(box, (wear) => {
		const [left = [], right = []] = ['left', 'right'].map((side) => {
			wear(`text-align:${side}!important`);
			return textLines(box, ruler);
		});
		return haveMoved(left, right);
	});
	return hasRoom ? null : self.side;
}

// 테마가 같은 가족을 여러 역할로 쓰면 어느 역할인지 짐작하지 않는다. 시스템 고정폭 글꼴도 견준다.
function fontRole(css: CSSStyleDeclaration): LettersJson['role'] {
	const first = (value: string) => value.split(',')[0]?.trim().replace(/^["']|["']$/g, '');
	const family = first(css.fontFamily);
	const matches = (['heading', 'sans', 'mono'] as const).filter((role) => family && first(css.getPropertyValue('--font-' + role)) === family);
	return matches.length === 1 ? matches[0] : undefined;
}

/**
 * 글자 값. text 는 보이는 첫 글이고 whole 은 그 온 글을 담은 요소다. 장면이 쪼개 그린 글은 조각이 아니라 온 글이 한쪽에 놓이므로, 글이 놓인
 * 쪽은 whole 에서 먼저 읽는다
 */
export function lettersOf({ target, theme }: StageFrame, text: Element, whole: Element, ruler: Ruler): LettersJson {
	const css = getComputedStyle(text);
	let line = text;
	while (line !== whole && line.parentElement !== null && getComputedStyle(line).display.startsWith('inline')) line = line.parentElement;
	const { direction, textAlign } = getComputedStyle(line);
	const [start, end] = direction === 'rtl' ? (['right', 'left'] as const) : (['left', 'right'] as const);
	const align = textAlign.replace(/^-(?:webkit|moz)-/, '');
	const side = sideOf(whole, target, ruler) ?? (whole === text ? null : sideOf(text, target, ruler));
	return {
		role: fontRole(css), family: ownFamilyName(text.ownerDocument, theme, css.fontFamily), size: hundredths(Number.parseFloat(css.fontSize)), weight: Number(css.fontWeight),
		align: side ?? (align === 'center' || align === 'left' || align === 'right' ? align : align === 'end' ? end : start)
	};
}

/** 폭의 값. 도형 안의 요소에는 폭이 듣지 않아 null 이고, 도형 자신은 상자의 폭을 그 단위로 낸다 */
export function widthOf(element: Element, ruler: Ruler): number | null {
	if (element instanceof HTMLElement) return element.offsetWidth;
	return element.parentElement instanceof SVGElement ? null : hundredths(ruler.boxOf(element).w / ruler.unitOf(element));
}

/** 같은 글의 줄이 0.5px 넘게 옮겨 갔는지 */
export const haveMoved = (before: readonly BoxJson[], after: readonly BoxJson[]): boolean => before.some(({ x, y }, i) => {
	const line = after[i];
	return line !== undefined && Math.hypot(line.x - x, line.y - y) > 0.5;
});

/** 글이 실제로 차지한 줄마다의 상자. 글 상자는 글보다 넓을 수 있다 */
export function textLines(element: Element, ruler: Ruler): readonly BoxJson[] {
	const doc = element.ownerDocument;
	const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const range = doc.createRange();
	const lines: BoxJson[] = [];
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (node.nodeValue?.trim() === '' || node.parentElement === null || !ruler.isShown(node.parentElement)) continue;
		range.selectNodeContents(node);
		for (const rect of range.getClientRects()) {
			const line = ruler.boxOf(rect);
			if (line.w > 1 && line.h > 1) lines.push(line);
		}
	}
	return lines;
}

// ---------- 단 묶음 ----------

/** 두 단으로 나눈 그리드의 단 폭(그 요소의 px). 단이 둘이 아니거나, 어느 단이 40px 보다 좁거나, 묶음이 480px 보다 좁으면 null 이다 */
export function tracksOf(element: Element, ruler: Ruler): readonly [number, number] | null {
	const css = getComputedStyle(element);
	if (!css.display.includes('grid')) return null;
	const [left, right, ...more] = css.gridTemplateColumns.split(' ').filter((track) => track.endsWith('px')).map(Number.parseFloat);
	if (left === undefined || right === undefined || more.length > 0) return null;
	const unit = ruler.unitOf(element);
	return Math.min(left, right) * unit >= 40 && ruler.boxOf(element).w >= 480 ? [left, right] : null;
}

/** 요소를 품은 가장 가까운 단 묶음. 없으면 문서 차례의 첫 묶음이다 */
export function columnsNear(target: Element, { screen }: Sight, ruler: Ruler, element: Element | null): Element | null {
	const isColumns = (at: Element): boolean => tracksOf(at, ruler) !== null && ruler.isShown(at);
	for (let at = element; at !== null && at !== target; at = at.parentElement) if (isColumns(at)) return at;
	return screen.all.find((seen) => isColumns(seen.element))?.element ?? null;
}

/** 두 단 사이 가운데의 x */
export function splitOf(element: Element, ruler: Ruler, [left]: readonly [number, number]): number {
	const css = getComputedStyle(element);
	const inset = [css.borderLeftWidth, css.paddingLeft, css.columnGap].map((size) => Number.parseFloat(size) || 0);
	const [border = 0, padding = 0, gap = 0] = inset;
	return hundredths(ruler.boxOf(element).x + (border + padding + left + gap / 2) * ruler.unitOf(element));
}

/**
 * 흐름에서 자리를 차지하는 자식이 둘이고 둘 다 보이는지. 좌우 바꾸기는 첫 자식을 맨 뒤로 보내므로, 보이지 않는 셋째가 있거나 장면이 자식의
 * 단을 정해 놓았어도 안 된다
 */
export function isPair(element: Element, ruler: Ruler): boolean {
	const children = [...element.children].filter((child) => {
		const css = getComputedStyle(child);
		return css.display !== 'none' && css.position !== 'absolute' && css.position !== 'fixed';
	});
	return children.length === 2 && children.every((child) => ruler.isShown(child) && getComputedStyle(child).gridColumnStart === 'auto');
}
