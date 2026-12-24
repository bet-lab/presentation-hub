import { THEME_CONTRACT } from '@presentation-hub/scene-kit/core';
import type { NoTheme } from './deck.model.ts';
import { ThemeName } from './deck.values.ts';
import type { MissingValueJson } from './message.wire.ts';
import { createFinder, hasOwnText, keyOf, readScreen, type Seen } from './overlay-find.client.ts';
import { FieldPlace, type Adjustment, type DeckType, type FontChoice, type SegmentOverlay } from './overlay.model.ts';
import type { FontName, TypeScale } from './overlay.values.ts';

// 테마 위에 덧씌운 값을 무대 틀 하나에 건다. 덱 전체 글자는 테마 뿌리의 변수로, 요소의 값은 요소에 단 표시와 스타일시트 하나로 건다.
// 장면의 인라인 스타일과 자식 순서는 고치지 않는다. 요소에 걸 값이 없으면 표시도 감시도 스타일시트도 두지 않는다.

export type OverlayLayer = {
	/** 첫 그리기나 update 바로 뒤에 부른다. 처음이거나 그 사이 화면의 요소나 글이 바뀌었으면 다시 찾아 건다 */
	sync(): void;
	/** 건 값이 부른 글꼴을 다 읽으면 끝난다. 읽지 못한 글꼴도 끝난 것이다 */
	settled(): Promise<void>;
	/** 지금 화면에서 걸지 못한 값 */
	missing(): readonly MissingValueJson[];
	remove(): void;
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
const SIZE_STEPS = THEME_CONTRACT.filter((name) => name.startsWith('--font-size-'));
/** 글 안에 있어도 제 크기의 상자를 갖는 요소 */
const REPLACED = 'img,video,canvas,iframe,object,embed';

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

/** 테마가 싣는 가족이면 fallback 을 뒤에 이은 font-family 값, 없는 가족이면 null */
function ownFamily(doc: Document, theme: ThemeName | NoTheme, font: FontName, fallback: string): string | null {
	const prefix = prefixOf(theme);
	if (prefix === null) return null;
	const family = prefix + font.text;
	let listed = false;
	doc.fonts.forEach((face) => {
		listed ||= familyOf(face) === family;
	});
	return listed ? `"${family}", ${fallback}` : null;
}

/** 덱 전체 글자를 테마 뿌리의 변수로 건다. 테마에 없는 글꼴을 돌려준다 */
function wearType(o: OverlayOptions, type: DeckType): MissingValueJson[] {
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

/** 덮는 차례: 칸 전체, 목록의 항목, 자식 차례. 같으면 파일에 적은 차례다 */
const rankOf = ({ place }: Adjustment): number => (place instanceof FieldPlace ? place.path.parts.length : Number.MAX_SAFE_INTEGER);

/** 폭과 옮긴 자리, 정렬이 듣지 않는 까닭. 글 속의 조각은 상자가 아니고, 가로로 늘어선 묶음의 자식은 제 폭보다 묶음의 셈을 따른다 */
type BoxKind = {
	readonly inline: boolean;
	readonly inRow: boolean;
	/** 글 속 조각의 줄을 맞추는 상자. 그 글만 담은 가장 가까운 상자이고, 없으면 null 이다 */
	readonly lineBox: Element | null;
};

/** 가장 바깥은 장면을 그리는 자리다 */
function boxKind(element: Element, target: Element): BoxKind {
	if (!(element instanceof HTMLElement)) return { inline: false, inRow: false, lineBox: null };
	const parent = element.parentElement && getComputedStyle(element.parentElement);
	const inline = getComputedStyle(element).display === 'inline' && !element.matches(REPLACED);
	return {
		inline, inRow: parent !== null && /flex$/.test(parent.display) && !parent.flexDirection.startsWith('column'),
		lineBox: inline ? lineBoxOf(element, target) : null
	};
}

const holdsOnly = (box: Element, piece: Element): boolean =>
	box.contains(piece) && keyOf(box.textContent ?? '') === keyOf(piece.textContent ?? '');

function lineBoxOf(piece: Element, target: Element): Element | null {
	for (let at = piece.parentElement; at !== null && at !== target && holdsOnly(at, piece); at = at.parentElement) {
		if (getComputedStyle(at).display !== 'inline') return at;
	}
	return null;
}

export function createOverlayLayer(o: OverlayOptions): OverlayLayer {
	const { overlay, target } = o;
	const { adjust, props } = overlay;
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
	if (adjust.length === 0 || props === null) {
		return {
			sync: () => {},
			settled: overlay.typography === null ? () => Promise.resolve() : settled,
			missing: () => deckMissing,
			remove: () => {}
		};
	}

	const view = doc.defaultView ?? window;
	const find = createFinder(adjust, props);
	const ordered = adjust.map((item, index) => ({ item, index })).sort((a, b) => rankOf(a.item) - rankOf(b.item) || a.index - b.index);
	const families = adjust.map(({ font }) => {
		if (font === null) return null;
		return font.isRole() ? `var(--font-${font.text})` : ownFamily(doc, o.theme, font, 'var(--font-sans)');
	});
	const fontMissing = adjust.map(({ font }, index) => (font !== null && families[index] === null ? font.text : null));

	serial += 1;
	const frame = serial;
	const sheet = new view.CSSStyleSheet();
	doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
	const names = new WeakMap<Element, string>();
	let count = 0;
	const nameOf = (element: Element): string => {
		const name = names.get(element) ?? `${frame}-${++count}`;
		names.set(element, name);
		return name;
	};
	const kinds = new WeakMap<Element, BoxKind>();
	let marked: ReadonlySet<Element> = new Set();
	let css = '';
	let missing: readonly MissingValueJson[] = [];

	const write = (looks: ReadonlyMap<Element, Declarations>): void => {
		for (const element of marked) if (!looks.has(element)) element.removeAttribute(MARK);
		for (const element of looks.keys()) {
			if (element.getAttribute(MARK) !== nameOf(element)) element.setAttribute(MARK, nameOf(element));
		}
		marked = new Set(looks.keys());
		const next = [...looks].map(([element, look]) => {
			const kind = kinds.get(element);
			const values = [...look];
			if (kind?.inline && (look.has('width') || look.has('translate'))) values.push(['display', 'inline-block']);
			if (kind?.inRow && look.has('width')) values.push(['flex', 'none']);
			return `[${MARK}="${nameOf(element)}"] { ${values.map(([name, value]) => `${name}: ${value} !important`).join('; ')} }`;
		}).join('\n');
		if (next === css) return;
		css = next;
		sheet.replaceSync(css);
	};

	const apply = (): void => {
		const found = find(readScreen(target));
		const looks = new Map<Element, Declarations>();
		const put = (element: Element, name: string, value: string): void => {
			looks.set(element, (looks.get(element) ?? new Map<string, string>()).set(name, value));
		};
		/** 정렬을 준 요소와 그 정렬. 덮는 차례다 */
		const aligned: [Element, string][] = [];
		for (const { item, index } of ordered) {
			const family = families[index] ?? null;
			for (const seen of found[index] ?? []) {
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
		/** 줄은 상자가 맞추므로 글 속의 조각에 준 정렬은 그 상자에 건다. 상자에 따로 준 정렬은 덮지 않는다 */
		const lend = (): void => {
			const lent = new Set<Element>();
			for (const [element, side] of aligned) {
				const box = kinds.get(element)?.lineBox ?? null;
				if (box === null || looks.get(element)?.has('width') || !holdsOnly(box, element)) continue;
				if (looks.get(box)?.has('text-align') && !lent.has(box)) continue;
				put(box, 'text-align', side);
				lent.add(box);
			}
		};
		const measure = (element: Element): void => {
			if (!kinds.has(element)) kinds.set(element, boxKind(element, target));
		};
		lend();
		write(looks);
		// 값을 건 뒤에 읽는다. 걸기 전에 스타일을 계산하게 하면 장면이 건 전환이 원래 값에서부터 움직인다
		for (const [element, look] of looks) if (look.has('width') || look.has('translate')) measure(element);
		for (const [element] of aligned) measure(element);
		lend();
		write(looks);
		missing = adjust.flatMap((_, item) => [
			...(found[item]?.length ? [] : [{ segment, item, font: null }]),
			...(fontMissing[item] ? [{ segment, item, font: fontMissing[item] }] : [])
		]);
	};

	let observer: MutationObserver | null = null;
	const sync = (): void => {
		if (observer !== null) {
			if (observer.takeRecords().length > 0) apply();
			return;
		}
		observer = new view.MutationObserver(() => {
			const before = JSON.stringify(missing);
			apply();
			if (JSON.stringify(missing) !== before) o.changed();
		});
		observer.observe(target, { childList: true, characterData: true, subtree: true, attributeFilter: ['data-object-from'] });
		apply();
	};

	return {
		sync,
		settled,
		missing: () => [...deckMissing, ...missing],
		remove: () => {
			observer?.disconnect();
			doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((other) => other !== sheet);
		}
	};
}
