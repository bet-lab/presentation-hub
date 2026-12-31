import { THEME_CONTRACT } from '@presentation-hub/scene-kit/core';
import type { NoTheme } from './deck.model.ts';
import { ThemeName } from './deck.values.ts';
import type { MissingValueJson } from './message.wire.ts';
import { createFinder, hasOwnText, readScreen, type FindAdjusted, type Seen } from './overlay-find.client.ts';
import { FieldPlace, type Adjustment, type DeckType, type FontChoice, type SegmentOverlay } from './overlay.model.ts';
import type { FontName, TypeScale } from './overlay.values.ts';
import { keyOf } from './same-text.values.ts';
import type { SceneProps } from './scene-input.values.ts';

// 테마 위에 덧씌운 값을 무대 틀 하나에 건다. 덱 전체 글자는 테마 뿌리의 변수로, 요소의 값은 요소에 단 표시와 스타일시트 하나로 건다.
// 장면의 인라인 스타일과 자식 순서는 고치지 않는다. 요소에 걸 값이 없으면 표시도 감시도 스타일시트도 두지 않는다.

export type OverlayLayer = {
	/** 첫 그리기나 update 바로 뒤에 부른다. 처음이거나 그 사이 화면의 요소나 글이 바뀌었으면 다시 찾아 건다 */
	sync(): void;
	/** 건 값이 부른 글꼴을 다 읽으면 끝난다. 읽지 못한 글꼴도 끝난 것이다 */
	settled(): Promise<void>;
	/** 지금 화면에서 걸지 못한 덱의 값 */
	missing(): readonly MissingValueJson[];
	remove(): void;
} & OverlayProbe;

/** 목록의 항목 하나와 지금 그 값을 건 요소. index 는 목록에서의 차례다 */
export type Worn = { readonly index: number; readonly item: Adjustment; readonly seen: readonly Seen[] };

/** 요소 도구가 값을 바꿔 걸고 재는 길. 쓰지 않으면 틀은 덱의 값만 건 채 그대로다 */
export type OverlayProbe = {
	/** 지금 건 목록. 뒤의 것이 앞의 것을 덮는 차례다. 장면이 바꾼 화면이 있으면 먼저 다시 찾아 건다 */
	worn(): readonly Worn[];
	/** 덱의 값 대신 이 목록을 건다. null 이면 덱의 값으로 돌린다. 장면이 건 전환을 움직이지 않는다 */
	wear(adjust: readonly Adjustment[] | null): void;
	/** hide 가 고른 항목의 값을 빼 가며 읽고, 끝나면 되돌린다. 한 차례 안에서 끝나 화면에는 보이지 않는다 */
	peek<T>(read: (hide: (skip: (worn: Worn) => boolean) => void) => T): T;
	/** 지금 건 값에 항목 하나를 더 얹어 읽고, 끝나면 되돌린다 */
	trying<T>(seen: Seen, item: Adjustment, read: () => T): T;
};

export type OverlayOptions = {
	/** 문서에 붙인 테마 뿌리 */
	root: HTMLElement;
	/** 장면을 그리는 자리 */
	target: HTMLElement;
	theme: ThemeName | NoTheme;
	overlay: SegmentOverlay;
	/** 장면이 스스로 화면을 바꿔 걸지 못한 값이 달라졌다 */
	changed(): void;
};

/** 값을 건 요소에 다는 표시. 값은 문서 안에서 겹치지 않는다 */
const MARK = 'data-ph-value';
/** 폭을 준 요소에 함께 다는 표시. 그림의 크기를 틀이 미리 셈하는 장면이 이 표시를 보고 틀을 그림에 맞춘다 */
const WIDTH = 'data-ph-width';
/** 준 폭 자체. 자른 그림이 이 폭으로 보일 부분을 셈한다 */
const WIDTH_VALUE = '--ph-width';
const SIZE_STEPS = THEME_CONTRACT.filter((name) => name.startsWith('--font-size-'));
/** 글 안에 있어도 제 크기의 상자를 갖는 요소 */
const REPLACED = 'img,video,canvas,iframe,object,embed';
/** 상자의 폭을 글에 맡기는 값 */
const BY_TEXT = /^(?:auto|(?:fit|max|min)-content)$/;

/** 속성마다의 값 */
type Declarations = Map<string, string>;

/** 문서에서 틀을 가르는 번호 */
let serial = 0;

const thousandths = (value: number): number => Math.round(value * 1000) / 1000;

const scaled = (raw: string, scale: TypeScale): string => {
	const px = /^(\d*\.?\d+)px$/.exec(raw)?.[1];
	return px === undefined ? `calc((${raw}) * ${scale.value})` : `${thousandths(Number(px) * scale.value)}px`;
};

/** 문서의 글꼴 가족과 그 가운데 이 테마가 싣는 것의 이름 앞머리 */
const familyOf = (face: FontFace): string => face.family.replace(/^["']|["']$/g, '');
const prefixOf = (theme: ThemeName | NoTheme): string | null => (theme instanceof ThemeName ? `${theme.text}__` : null);

const isListed = (doc: Document, family: string): boolean => {
	let listed = false;
	doc.fonts.forEach((face) => {
		listed ||= familyOf(face) === family;
	});
	return listed;
};

/** 테마가 싣는 가족이면 fallback 을 뒤에 이은 font-family 값, 없는 가족이면 null */
function ownFamily(doc: Document, theme: ThemeName | NoTheme, font: FontName, fallback: string): string | null {
	const prefix = prefixOf(theme);
	return prefix !== null && isListed(doc, prefix + font.text) ? `"${prefix + font.text}", ${fallback}` : null;
}

/** 계산된 font-family 의 첫 가족이 테마가 싣는 것이면 테마 id 를 뺀 이름, 아니면 null */
export function ownFamilyName(doc: Document, theme: ThemeName | NoTheme, families: string): string | null {
	const prefix = prefixOf(theme);
	const [, quoted, plain = ''] = /^\s*(?:["']([^"']*)["']|([^,]*))/.exec(families) ?? [];
	const first = quoted ?? plain.trim();
	return prefix !== null && first.startsWith(prefix) && isListed(doc, first) ? first.slice(prefix.length) : null;
}

/** 덱 전체 글자를 테마 뿌리의 변수로 건다. 테마에 없는 글꼴을 돌려준다 */
function wearType(o: Pick<OverlayOptions, 'root' | 'theme'>, type: DeckType): MissingValueJson[] {
	const { root } = o;
	const theme = getComputedStyle(root);
	const read = (name: string): string => theme.getPropertyValue(name).trim();
	const missing: MissingValueJson[] = [];
	const family = ({ font }: FontChoice): string | null => {
		if (font === null) return null;
		if (font.isRole()) return read(`--font-${font.text}`) || null;
		const own = ownFamily(root.ownerDocument, o.theme, font, read('--font-sans') || 'sans-serif');
		if (own === null) missing.push({ segment: null, item: null, font: font.text });
		return own;
	};
	// 테마의 값을 모두 읽은 뒤에 건다. 걸면서 읽으면 앞에 건 값을 테마의 값으로 읽는다
	const values: [string, string | null][] = [];
	const { scale, title, body } = type;
	if (scale !== null) {
		for (const name of SIZE_STEPS) {
			const raw = read(name);
			if (raw !== '') values.push([name, scaled(raw, scale)]);
		}
	}
	if (title !== null) values.push(['--font-heading', family(title)], ['--font-weight-title', title.weight && String(title.weight.value)]);
	if (body !== null) {
		const weight = body.weight && String(body.weight.value);
		// 기본 장면의 대부분은 본문 굵기를 변수로 읽지 않고 물려받는다
		values.push(['--font-sans', family(body)], ['--font-weight-body', weight], ['--font-weight-normal', weight], ['font-weight', weight]);
	}
	for (const [name, value] of values) if (value !== null) root.style.setProperty(name, value);
	return missing;
}

/** 캡처에서 테마 변수가 바뀌면 원래 배율과 글꼴 역할을 새 값 위에 다시 건다. 앞서 계산한 크기를 거둬야 배율이 누적되지 않는다. */
export function refreshType(root: HTMLElement, theme: OverlayOptions['theme'], type: DeckType): void {
	if (type.scale) for (const name of SIZE_STEPS) root.style.removeProperty(name);
	if (type.title?.font) root.style.removeProperty('--font-heading');
	if (type.body?.font) root.style.removeProperty('--font-sans');
	wearType({ root, theme }, type);
}

const descendants = (seen: Seen): readonly Seen[] => seen.children.flatMap((child) => [child, ...descendants(child)]);
const hasText = (seen: Seen): boolean => seen.full.trim() !== '';

/**
 * 글자 값을 받을 요소. 글을 직접 가졌으면 그 요소이고, 아니면 그 안의 글 모두다. 글을 보고 찾은 요소는 장면이 그 글을 낱말로 쪼개 그린
 * 것이라, 낱말 사이의 빈칸도 같은 크기가 되게 사이에 낀 요소까지 건다
 */
function textsOf(seen: Seen, { place }: Adjustment): readonly Seen[] {
	if (hasOwnText(seen)) return [seen];
	const inside = descendants(seen);
	if (place instanceof FieldPlace ? !seen.declares : place.text !== null) return [seen, ...inside.filter(hasText)];
	const texts = inside.filter(hasOwnText);
	return texts.length > 0 ? texts : [seen];
}

// 편집기에도 실제로 그 글에 걸린 항목만, 스타일시트가 덮은 차례로 건넨다.
export function letterItems(worn: readonly Worn[], text: Element): number[] {
	return worn.filter(({ seen, item }) => seen.some((outer) =>
		outer.element.contains(text) && textsOf(outer, item).some(({ element }) => element === text)
	)).map(({ index }) => index);
}

/** 덮는 차례: 칸 전체, 목록의 항목, 자식 차례. 같으면 파일에 적은 차례다 */
const rankOf = ({ place }: Adjustment): number => (place instanceof FieldPlace ? place.path.parts.length : Number.MAX_SAFE_INTEGER);

/** 폭과 옮긴 자리, 정렬이 듣지 않는 까닭. 글 속의 조각은 상자가 아니고, 가로로 늘어선 묶음의 자식은 제 폭보다 묶음의 셈을 따른다 */
type BoxKind = {
	readonly inline: boolean;
	readonly inRow: boolean;
	/** 글 속 조각의 줄을 맞추는 상자. 그 글만 담은 가장 가까운 상자이고, 없으면 null 이다 */
	readonly lineBox: Element | null;
	/** 줄을 맞추는 상자를 부모 안에서 옮기는 속성. 옮기지 않는 상자면 null 이다 */
	readonly self: SelfAlign['name'] | null;
};

export type SelfAlign = { readonly name: 'justify-self' | 'align-self'; readonly side: 'left' | 'center' | 'right' };

/** left 나 right 로 제자리에서 비켜 세운 상자인지. 위아래로만 비킨 것은 세지 않는다 */
const isShifted = ({ position, left, right }: CSSStyleDeclaration): boolean =>
	position !== 'static' && [left, right].some((inset) => Math.abs(Number.parseFloat(inset)) > 0);

/**
 * 격자나 세로 묶음이 한쪽에 놓은 상자인지와, 지금 어느 쪽에 놓였는지. 늘여 놓은 상자는 null 이다. 그 상자를 옮기면 바탕과 테두리가 글 폭으로
 * 줄어든다. 장면이 비켜 세운 상자도 null 이다. 비킨 거리는 놓인 쪽에서 재므로 쪽을 바꾸면 장면이 정한 자리에서 벗어난다
 */
export function selfAlignOf(element: Element): SelfAlign | null {
	if (!(element instanceof HTMLElement) || element.parentElement === null) return null;
	const css = getComputedStyle(element);
	const parent = getComputedStyle(element.parentElement);
	const inGrid = parent.display.endsWith('grid');
	const inColumn = parent.display.endsWith('flex') && parent.flexDirection.startsWith('column');
	if ((!inGrid && !inColumn) || css.position === 'absolute' || css.position === 'fixed' || isShifted(css)) return null;
	const name = inGrid ? 'justify-self' : 'align-self';
	const own = css.getPropertyValue(name);
	const value = own === '' || own === 'auto' ? parent.getPropertyValue(inGrid ? 'justify-items' : 'align-items') : own;
	if (value === '' || /^(?:legacy$|normal|stretch)/.test(value)) return null;
	if (value.includes('center')) return { name, side: 'center' };
	const isEnd = /end$/.test(value) !== (parent.direction === 'rtl');
	return { name, side: value.includes('right') || (isEnd && !value.includes('left')) ? 'right' : 'left' };
}

/** 글 속에 놓여 제 상자가 없는 요소인지 */
export const isInline = (element: Element): boolean =>
	element instanceof HTMLElement && getComputedStyle(element).display === 'inline' && !element.matches(REPLACED);

/** 가장 바깥은 장면을 그리는 자리다. 장면이 요소나 그 부모를 숨겨 두었으면 어떤 상자인지 아직 알 수 없어 null 이다 */
function boxKind(element: Element, target: Element): BoxKind | null {
	if (!(element instanceof HTMLElement)) return { inline: false, inRow: false, lineBox: null, self: null };
	const parent = element.parentElement && getComputedStyle(element.parentElement);
	if (getComputedStyle(element).display === 'none' || parent?.display === 'none') return null;
	const inline = isInline(element);
	const lineBox = inline ? lineBoxOf(element, target) : null;
	const box = inline ? lineBox : element;
	return {
		inline, inRow: parent !== null && /flex$/.test(parent.display) && !parent.flexDirection.startsWith('column'),
		lineBox, self: box && (selfAlignOf(box)?.name ?? null)
	};
}

const holdsOnly = (box: Element, piece: Element): boolean =>
	box.contains(piece) && keyOf(box.textContent ?? '') === keyOf(piece.textContent ?? '');

/** 글 속 조각의 줄을 맞추는 상자. 그 글만 담은 가장 가까운 상자이고, 없으면 null 이다 */
export function lineBoxOf(piece: Element, target: Element): Element | null {
	for (let at = piece.parentElement; at !== null && at !== target && holdsOnly(at, piece); at = at.parentElement) {
		if (getComputedStyle(at).display !== 'inline') return at;
	}
	return null;
}

/** 목록 하나를 거는 데 드는 것. 찾는 규칙과 테마의 글꼴은 목록마다 한 번만 읽는다 */
type Wearing = {
	readonly adjust: readonly Adjustment[];
	readonly find: FindAdjusted;
	readonly ordered: readonly { readonly item: Adjustment; readonly index: number }[];
	readonly families: readonly (string | null)[];
};

function wearing(doc: Document, theme: ThemeName | NoTheme, adjust: readonly Adjustment[], props: SceneProps): Wearing {
	return {
		adjust,
		find: createFinder(adjust, props),
		ordered: adjust.map((item, index) => ({ item, index })).sort((a, b) => rankOf(a.item) - rankOf(b.item) || a.index - b.index),
		families: adjust.map(({ font }) => {
			if (font === null) return null;
			return font.isRole() ? `var(--font-${font.text})` : ownFamily(doc, theme, font, 'var(--font-sans)');
		})
	};
}

export function createOverlayLayer(o: OverlayOptions): OverlayLayer {
	const { overlay, target } = o;
	const { props } = overlay;
	const doc = target.ownerDocument;
	const segment = overlay.segment?.value ?? null;
	const deckMissing = overlay.typography === null ? [] : wearType(o, overlay.typography);

	/** 이 무대의 테마가 싣는 글꼴 가운데 받는 중인 것이 다 끝나기를 기다린다 */
	const settled = async (): Promise<void> => {
		const prefix = prefixOf(o.theme);
		if (prefix === null) return;
		// 레이아웃을 돌려야 엔진이 건 값에 쓸 글꼴을 받기 시작한다
		void o.root.getBoundingClientRect();
		const loading: Promise<unknown>[] = [];
		doc.fonts.forEach((face) => {
			if (face.status === 'loading' && familyOf(face).startsWith(prefix)) loading.push(face.loaded.catch(() => undefined));
		});
		await Promise.all(loading);
	};

	const view = doc.defaultView ?? window;
	const own = overlay.adjust.length === 0 || props === null ? null : wearing(doc, o.theme, overlay.adjust, props);
	/** 지금 건 목록. 걸 값이 없으면 null 이고, 표시도 감시도 스타일시트도 두지 않는다 */
	let on = own;
	let sheet: CSSStyleSheet | null = null;
	let observer: MutationObserver | null = null;
	let removed = false;

	serial += 1;
	const frame = serial;
	const names = new WeakMap<Element, string>();
	let count = 0;
	const nameOf = (element: Element): string => {
		const name = names.get(element) ?? `${frame}-${++count}`;
		names.set(element, name);
		return name;
	};
	const kinds = new WeakMap<Element, BoxKind>();
	/** 정렬을 준 상자의 폭을 장면이 정해 두었는지. 그런 상자는 안의 글만 맞추고 옮기지 않는다 */
	const fixed = new WeakMap<Element, boolean>();
	/** 상자를 아직 읽지 못한 요소 */
	let unread: readonly Element[] = [];
	const marked = new Set<Element>();
	let css = '';
	let worn: readonly Worn[] = [];
	let missing: readonly MissingValueJson[] = [];

	/** 값을 스타일시트에 적는다. 표시는 더하기만 하고, 값이 빠진 요소의 것은 dress 가 걷는다 */
	const write = (looks: ReadonlyMap<Element, Declarations>): void => {
		for (const element of looks.keys()) {
			if (element.getAttribute(MARK) !== nameOf(element)) element.setAttribute(MARK, nameOf(element));
			marked.add(element);
		}
		for (const element of marked) element.toggleAttribute(WIDTH, looks.get(element)?.has('width') === true);
		const next = [...looks].map(([element, look]) => {
			const kind = kinds.get(element);
			const values = [...look];
			if (kind?.inline && (look.has('width') || look.has('translate'))) values.push(['display', 'inline-block']);
			const width = look.get('width');
			if (width !== undefined) values.push([WIDTH_VALUE, width]);
			if (kind?.inRow && look.has('width')) values.push(['flex', 'none']);
			return `[${MARK}="${nameOf(element)}"] { ${values.map(([name, value]) => `${name}: ${value} !important`).join('; ')} }`;
		}).join('\n');
		if (next === css) return;
		css = next;
		sheet?.replaceSync(css);
	};

	/** 항목의 값을 요소마다 모은다. 폭과 정렬이 듣는 자리는 그 요소의 상자를 이미 읽었을 때만 맞춘다 */
	const looksOf = (items: readonly Worn[]): ReadonlyMap<Element, Declarations> => {
		const looks = new Map<Element, Declarations>();
		const put = (element: Element, name: string, value: string): void => {
			looks.set(element, (looks.get(element) ?? new Map<string, string>()).set(name, value));
		};
		/** 정렬을 준 요소와 그 정렬. 덮는 차례다 */
		const aligned: [Element, string][] = [];
		for (const { item, index, seen: elements } of items) {
			const family = on?.families[index] ?? null;
			for (const seen of elements) {
				const { element } = seen;
				for (const text of textsOf(seen, item)) {
					if (family !== null) put(text.element, 'font-family', family);
					if (item.size !== null) put(text.element, 'font-size', `${item.size.px}px`);
					if (item.weight !== null) put(text.element, 'font-weight', String(item.weight.value));
				}
				if (item.align !== null) {
					// 정렬은 글을 담은 상자가 정한다. 사이에 낀 상자가 제 정렬을 가질 수 있다
					put(element, 'text-align', item.align.name);
					aligned.push([element, item.align.name]);
					if (!hasOwnText(seen)) {
						for (const inside of descendants(seen).filter(hasText)) put(inside.element, 'text-align', item.align.name);
					}
				}
				if (item.move !== null) put(element, 'translate', `${item.move.x}px ${item.move.y}px`);
				if (item.width !== null) {
					put(element, 'width', `${item.width.px}px`);
					put(element, 'max-width', 'none');
					put(element, 'box-sizing', 'border-box');
				}
				if (item.cols !== null) {
					put(element, 'grid-template-columns', `minmax(0, ${item.cols.left}fr) minmax(0, ${item.cols.right}fr)`);
				}
				const [first] = seen.children;
				if (item.swap !== null && first !== undefined) put(first.element, 'order', '1');
			}
		}
		// 줄은 상자가 맞추므로 글 속의 조각에 준 정렬은 그 상자에 건다. 상자에 따로 준 정렬은 덮지 않는다
		const lent = new Set<Element>();
		/** 폭을 글에 맡긴 상자는 한 줄이면 안의 글이 움직일 자리가 없어 상자를 함께 옮긴다. 여러 줄로 접혀도 같아야 글을 고칠 때 자리가 뛰지 않는다 */
		const shiftBox = (box: Element, self: SelfAlign['name'] | null | undefined, side: string): void => {
			if (self == null || fixed.get(box) === true) return;
			const rtl = box.parentElement !== null && getComputedStyle(box.parentElement).direction === 'rtl';
			put(box, self, side === 'center' ? side : (side === 'left') === rtl ? 'end' : 'start');
		};
		for (const [element, side] of aligned) {
			const kind = kinds.get(element);
			const box = kind?.lineBox ?? null;
			if (box === null) shiftBox(element, kind?.self, side);
			if (box === null || looks.get(element)?.has('width') || !holdsOnly(box, element)) continue;
			if (looks.get(box)?.has('text-align') && !lent.has(box)) continue;
			put(box, 'text-align', side);
			shiftBox(box, kind?.self, side);
			lent.add(box);
		}
		return looks;
	};

	/** 지금 찾아 둔 요소에 값을 건다 */
	const dress = (): void => {
		const looks = looksOf(worn);
		for (const element of marked) {
			if (looks.has(element)) continue;
			element.removeAttribute(MARK);
			element.removeAttribute(WIDTH);
			marked.delete(element);
		}
		write(looks);
	};

	/** 정렬을 준 상자 가운데 옮길 수 있으나 폭을 누가 정했는지 아직 모르는 것. 글이 없는 그림은 옮기는 것이 곧 맞추는 것이라 가리지 않는다 */
	const unsized = (items: readonly Worn[]): readonly Element[] => items.flatMap(({ item, seen }) => (item.align === null ? [] : seen)).flatMap(({ element }) => {
		const kind = kinds.get(element);
		const box = kind?.lineBox ?? element;
		return kind?.self && !fixed.has(box) && box.textContent.trim() !== '' ? [box] : [];
	});

	/**
	 * 장면이 상자의 폭을 정했는지 읽어 둔다. 덱이 준 폭으로 가리면 폭을 주는 순간 상자가 옮겨 가므로 건 값을 모두 걷고 읽는다. 전환을 끈 채
	 * 부르고, 부른 뒤에 값을 다시 건다
	 */
	const readWidths = (boxes: readonly Element[]): void => {
		if (boxes.length === 0) return;
		write(new Map());
		for (const box of boxes) fixed.set(box, !BY_TEXT.test(String(box.computedStyleMap().get('width'))));
	};

	/** 상자를 읽어 폭과 정렬을 맞춘다. 장면이 숨긴 요소는 남겨 두었다가 보일 때 읽는다 */
	const readBoxes = (): void => {
		const { length } = unread;
		unread = unread.filter((element) => {
			const kind = boxKind(element, target);
			if (kind !== null) kinds.set(element, kind);
			return kind === null;
		});
		const boxes = unsized(worn);
		if (boxes.length > 0) {
			withoutTransitions(doc, () => {
				readWidths(boxes);
				dress();
			});
		} else if (unread.length < length) dress();
	};

	const apply = (): void => {
		const found = on?.find(readScreen(target)) ?? [];
		worn = on?.ordered.map(({ item, index }) => ({ index, item, seen: found[index] ?? [] })) ?? [];
		dress();
		// 상자는 값을 건 뒤에 읽는다. 걸기 전에 스타일을 계산하게 하면 장면이 건 전환이 원래 값에서부터 움직인다
		const boxed = worn.filter(({ item }) => item.width !== null || item.move !== null || item.align !== null);
		unread = boxed.flatMap(({ seen }) => seen.map(({ element }) => element)).filter((element) => !kinds.has(element));
		readBoxes();
		// 다른 목록을 건 동안에도 걸지 못한 값은 덱의 것을 알린다
		if (on === own) missing = own === null ? [] : own.adjust.flatMap(({ font }, item) => [
			...(found[item]?.length ? [] : [{ segment, item, font: null }]),
			...(font !== null && own.families[item] === null ? [{ segment, item, font: font.text }] : [])
		]);
	};
	const refresh = (): void => {
		const before = JSON.stringify(missing);
		apply();
		if (JSON.stringify(missing) !== before) o.changed();
	};

	const addSheet = (): void => {
		sheet = new view.CSSStyleSheet();
		doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
	};
	const dropSheet = (): void => {
		doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((other) => other !== sheet);
		sheet = null;
	};
	const attach = (): void => {
		if (observer !== null) return;
		addSheet();
		observer = new view.MutationObserver(refresh);
		observer.observe(target, { childList: true, characterData: true, subtree: true, attributeFilter: ['data-object-from'] });
	};
	const detach = (): void => {
		if (observer === null) return;
		observer.disconnect();
		observer = null;
		dropSheet();
	};

	return {
		sync: () => {
			if (on === null) return;
			if (observer === null) {
				attach();
				apply();
			} else if (observer.takeRecords().length > 0) apply();
			else readBoxes();
		},
		settled: () => (on === null && overlay.typography === null ? Promise.resolve() : settled()),
		missing: () => [...deckMissing, ...missing],
		remove: () => {
			removed = true;
			detach();
		},
		worn: () => {
			if (observer !== null && observer.takeRecords().length > 0) refresh();
			return worn;
		},
		wear: (adjust) => {
			if (removed || props === null) return;
			const next = adjust === null || (own === null && adjust.length === 0) ? own : wearing(doc, o.theme, adjust, props);
			if (next === on) return;
			on = next;
			if (next !== null) attach();
			withoutTransitions(doc, refresh);
			if (next === null) detach();
		},
		peek: (read) => withoutTransitions(doc, () => {
			try {
				return read((skip) => write(looksOf(worn.filter((one) => !skip(one)))));
			} finally {
				dress();
			}
		}),
		trying: (seen, item, read) => withoutTransitions(doc, () => {
			const bare = sheet === null;
			if (bare) addSheet();
			try {
				const kind = kinds.get(seen.element) ?? boxKind(seen.element, target);
				if (kind !== null) kinds.set(seen.element, kind);
				const tried = [...worn, { index: -1, item, seen: [seen] }];
				readWidths(unsized(tried));
				write(looksOf(tried));
				return read();
			} finally {
				dress();
				if (bare) dropSheet();
			}
		})
	};
}

/**
 * run 동안 문서의 CSS 전환을 끈다. 끄지 않으면 값을 걷고 되돌릴 때마다 장면이 건 전환이 시작돼, 중간값을 읽고 화면이 움직인다. 도는
 * 전환을 끊지 않게 전환할 속성은 두고 길이만 없앤다
 */
function withoutTransitions<T>(doc: Document, run: () => T): T {
	const still = new (doc.defaultView ?? window).CSSStyleSheet();
	still.replaceSync('*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important }');
	doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, still];
	try {
		return run();
	} finally {
		// 되돌린 값으로 스타일을 계산해 둔 뒤에 켠다. 켜면서 계산하면 그 차이만큼 전환이 시작된다
		void doc.documentElement.getBoundingClientRect();
		doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((other) => other !== still);
	}
}
