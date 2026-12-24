import { FieldPlace, type Adjustment, type OrderPlace } from './overlay.model.ts';
import { ElementText, FieldPath, withoutUnseen } from './overlay.values.ts';
import type { SceneProps } from './scene-input.values.ts';

// 덧씌운 값이 걸릴 요소를 찾는다. 화면의 글을 구간의 내용(props)과 견주므로 화면의 자리가 밀려도 따라간다. 엉뚱한 요소에 걸릴 수
// 있으면 걸지 않는다. 한 번 찾을 때 요소마다 글을 한 번만 읽는다.

/** 화면에 있는 요소 하나. own 은 요소가 직접 가진 글, full 은 그 안의 글 전체다 */
export type Seen = {
	readonly element: Element;
	readonly tag: string;
	readonly own: string;
	readonly full: string;
	/** 이 요소가 보이는 칸. 장면이 그 요소나 가장 가까운 조상에 data-object-from 으로 적은 자리다 */
	readonly from: Pointer | null;
	/** 그 자리를 이 요소에 직접 적었다 */
	readonly declares: boolean;
	readonly children: readonly Seen[];
};

/** 장면 자리 안의 요소. 문서 차례다 */
export type ScreenReading = { readonly children: readonly Seen[]; readonly all: readonly Seen[] };

export type Pointer = readonly string[];

const SILENT = new Set(['style', 'script', 'template']);

/** 장면 자리 안의 요소와 글을 한 번 읽는다 */
export function readScreen(root: Element): ScreenReading {
	const all: Seen[] = [];
	const visit = (element: Element, outer: Pointer | null): Seen => {
		const place = all.length;
		const attribute = element.getAttribute('data-object-from');
		const path = attribute === null ? null : FieldPath.parse(attribute);
		const from = path instanceof FieldPath ? path.parts : outer;
		const tag = element.localName.toLowerCase();
		const children: Seen[] = [];
		let own = '';
		let full = '';
		// 바깥 요소가 안쪽보다 앞에 오게 자리를 먼저 잡는다
		all.length++;
		for (const node of element.childNodes) {
			if (node instanceof Text) {
				own += node.data;
				full += node.data;
			} else if (node instanceof Element) {
				const child = visit(node, from);
				children.push(child);
				own += ' ';
				full += child.tag === 'br' ? ' ' : child.full;
			}
		}
		const silent = SILENT.has(tag);
		const seen: Seen = {
			element, tag, own: silent ? '' : own, full: silent ? '' : full, from, declares: path instanceof FieldPath, children
		};
		all[place] = seen;
		return seen;
	};
	return { children: [...root.children].map((element) => visit(element, null)), all };
}

/** 글을 직접 가진 요소인지 */
export const hasOwnText = (seen: Seen): boolean => seen.own.trim() !== '';

// ---------- 내용 ----------

/** 글 하나를 견주는 꼴. 적은 그대로가 먼저이고, 장면이 걷어 낼 표시가 있으면 그것을 뺀 꼴이 뒤에 온다 */
type Forms = readonly string[];

/** 내용의 글이나 수 하나. whole 은 온 글, lines 는 여러 줄인 글의 줄마다, keys 는 그 꼴 모두다 */
export type Leaf = {
	readonly path: Pointer;
	readonly text: string;
	readonly isNumber: boolean;
	readonly whole: Forms;
	readonly lines: readonly Forms[];
	readonly keys: readonly string[];
};

/** 화면의 글과 내용의 글을 견주는 꼴. 장면은 글을 낱말이나 글자로 쪼개 그리고 보이지 않는 글자를 끼우므로, 빈칸과 함께 보지 않는다 */
export const keyOf = (text: string): string => withoutUnseen(text).replace(/\s+/g, '');
/** 장면이 그리지 않고 걷어 내는 표시를 뺀 글: **강조**, [강조], {강조}, $수식$. $5 나 ~5% 처럼 짝이 없는 기호는 글이다 */
const bareOf = (text: string): string =>
	text.replace(/\$([^$]+)\$/g, (_, formula: string) => formula.replace(/[_^{}~]/g, ''))
		.replace(/\*\*(.+?)\*\*/gs, '$1').replace(/\[([^\]]+)\]|\{([^}]+)\}/g, '$1$2');
const formsOf = (text: string, bare: string): Forms => [...new Set([keyOf(text), keyOf(bare)])].filter((key) => key !== '');
/** 쪼개 그린 글을 알아보는 꼴. 장면은 강조 표시와 괄호를 걷어 내고 그리고 목록의 글 앞에 번호를 붙이므로, 기호와 앞 번호를 뺀다 */
const plainOf = (key: string): string => key.replace(/[^\p{L}\p{N}]+/gu, '').replace(/^\p{N}+(?=\p{L})/u, '') || key;
const linesOf = (text: string): string[] => (text.includes('\n') ? [text, ...text.split('\n')] : [text]);

export const leavesOf = (value: unknown, path: Pointer = []): Leaf[] => {
	if (typeof value === 'string' || typeof value === 'number') {
		const text = String(value);
		const bare = bareOf(text);
		const whole = formsOf(text, bare);
		if (whole.length === 0) return [];
		const bareLines = bare.split('\n');
		const lines = bareLines.length === 1 ? [] : text.split('\n').map((line, index) => formsOf(line, bareLines[index] ?? ''));
		return [{ path, text, isNumber: typeof value === 'number', whole, lines, keys: [...new Set([whole, ...lines].flat())] }];
	}
	if (typeof value !== 'object' || value === null) return [];
	return Object.entries(value).flatMap(([name, child]) => leavesOf(child, [...path, name]));
};

/** 화면의 글을 내용의 글과 견주는 두 꼴. plain 은 쪼개 그린 글을 알아보는 꼴이다 */
export type TextKeys = { readonly full: string; readonly plain: string };

export const textKeys = (text: string): TextKeys => {
	const full = keyOf(text);
	return { full, plain: plainOf(full) };
};

/** 내용의 글들. 장면이 글에 번호를 붙이거나 표시를 걷어 내고 그려도 알아본다 */
export type ContentTexts = {
	/** 요소가 내용의 글 하나를 통째로 보이는지 */
	shows(text: TextKeys): boolean;
	/** 요소가 통째로 보이는 글이, key 를 품은 내용의 다른 글인지 */
	showsOther(text: TextKeys, key: string): boolean;
};

export function contentTexts(leaves: readonly Leaf[]): ContentTexts {
	const exact = new Set(leaves.flatMap((leaf) => leaf.keys));
	const plains = new Set([...exact].map(plainOf));
	return {
		shows: ({ full, plain }) => exact.has(full) || plains.has(plain),
		showsOther: ({ full, plain }, key) => {
			if (full !== key && exact.has(full)) return true;
			const wanted = plainOf(key);
			return plain !== wanted && plain.includes(wanted) && plains.has(plain);
		}
	};
}

export const valueAt = (props: SceneProps, path: Pointer): unknown =>
	path.reduce<unknown>(
		(value, name) => (typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? Reflect.get(value, name) : undefined),
		props.entries
	);

const covers = (outer: Pointer, inner: Pointer): boolean => outer.every((name, index) => inner[index] === name);
const sameOwner = (a: Pointer | null, b: Pointer | null): boolean => (a === null || b === null ? a === b : a.length === b.length && covers(a, b));
/** 값에 든 글 가운데 하나, 또는 그 글의 한 줄이 적어 둔 글인지 */
export const mentions = (value: unknown, wanted: ElementText): boolean =>
	leavesOf(value).some((leaf) => linesOf(leaf.text).some((line) => ElementText.of(line)?.text === wanted.text));

/** 그 자리에서 가장 안쪽 목록의 번호가 놓인 토막. 목록 안이 아니면 -1 이다 */
export const listStep = (props: SceneProps, path: Pointer): number =>
	path.findLastIndex((name, index) => /^\d+$/.test(name) && Array.isArray(valueAt(props, path.slice(0, index))));

/** 두 자리가 같은 목록의 같은 칸인지 */
const sameList = (props: SceneProps, a: Pointer, b: Pointer): boolean => {
	const step = listStep(props, a);
	return step !== -1 && step === listStep(props, b) && a.length === b.length && a.every((name, index) => index === step || b[index] === name);
};

/** 적어 둔 자리가 지금 가리키는 칸. 목록의 항목이고 그 번호의 글이 달라졌으면 같은 목록에서 그 글의 하나뿐인 항목이다 */
export function currentPath(props: SceneProps, { path, text }: FieldPlace): Pointer | null {
	const here = valueAt(props, path.parts);
	const step = text === null ? -1 : listStep(props, path.parts);
	if (text === null || step === -1) return here === undefined ? null : path.parts;
	if (mentions(here, text)) return path.parts;
	const list = valueAt(props, path.parts.slice(0, step));
	const moved = (Array.isArray(list) ? list : [])
		.map((_, index) => path.parts.with(step, String(index)))
		.filter((item) => mentions(valueAt(props, item), text));
	return moved.length === 1 ? moved[0] ?? null : null;
}

// ---------- 찾기 ----------

/** 글마다 그 글을 보이는 요소 */
const groupBy = (screen: ScreenReading, key: (seen: Seen) => string): ReadonlyMap<string, readonly Seen[]> => {
	const groups = new Map<string, Seen[]>();
	for (const seen of screen.all) {
		const text = key(seen);
		if (text === '') continue;
		const group = groups.get(text);
		if (group) group.push(seen);
		else groups.set(text, [seen]);
	}
	return groups;
};

/** 요소가 직접 가진 글과 안의 글 전체를 견주는 꼴 */
type Keys = TextKeys & { readonly own: string };

/** 화면을 읽은 것에서 항목마다 값을 걸 요소를 찾는다. 항목의 차례이고, 찾지 못한 항목은 빈 목록이다. 요소는 문서 차례다 */
export type FindAdjusted = (screen: ScreenReading) => readonly (readonly Seen[])[];

/** 화면을 보지 않고 정해지는 것. 자식 차례와 그 글이 내용에 있는지, 또는 지금 가리키는 칸과 그 안의 글이다. 가리키는 칸이 없으면 null 이다 */
type Sought =
	| { readonly order: OrderPlace; readonly inContent: boolean }
	| { readonly target: Pointer; readonly leaves: readonly Leaf[] }
	| null;

/** 구간 하나의 찾는 함수. props 는 그 구간이 그리는 내용이고 한 번만 읽는다 */
export function createFinder(adjust: readonly Pick<Adjustment, 'place'>[], props: SceneProps): FindAdjusted {
	const leaves = leavesOf(props.entries);
	const content = contentTexts(leaves);
	const texts = new Set(leaves.filter((leaf) => !leaf.isNumber).flatMap((leaf) => leaf.keys));
	/** 글마다 그 글이 든 칸의 수 */
	const uses = new Map<string, number>();
	for (const key of leaves.flatMap((leaf) => leaf.keys)) uses.set(key, (uses.get(key) ?? 0) + 1);
	const sought = adjust.map(({ place }): Sought => {
		if (!(place instanceof FieldPlace)) return { order: place, inContent: place.text !== null && mentions(props.entries, place.text) };
		const target = currentPath(props, place);
		return target === null ? null : { target, leaves: leaves.filter((leaf) => covers(target, leaf.path)) };
	});

	return (screen) => {
		const keys = new Map(screen.all.map((seen): [Seen, Keys] => [seen, { own: keyOf(seen.own), ...textKeys(seen.full) }]));
		const keysOf = (seen: Seen): Keys => keys.get(seen) ?? { own: '', full: '', plain: '' };
		const byOwn = groupBy(screen, (seen) => keysOf(seen).own);
		const byFull = groupBy(screen, (seen) => keysOf(seen).full);
		const declaring = screen.all.filter((seen) => seen.declares);
		/** 요소마다, 그 요소를 품고 내용의 글 하나를 통째로 보이는 요소의 글. 장면이 칸의 자리를 따로 적은 요소에서는 새로 센다 */
		const around = new Map<Seen, readonly Keys[]>();
		for (const seen of screen.all) {
			const text = keysOf(seen);
			const outer = around.get(seen) ?? [];
			const next = content.shows(text) ? [...outer, text] : outer;
			for (const child of seen.children) around.set(child, sameOwner(child.from, seen.from) ? next : []);
		}
		/** 내용의 다른 글을 쪼개 그린 조각인지 */
		const isPiece = (seen: Seen, key: string): boolean => (around.get(seen) ?? []).some((text) => content.showsOther(text, key));

		/** 장면이 적은 자리 가운데 그 칸을 품은 가장 안쪽 것. 그 칸의 글은 그 요소 안에만 있다 */
		const owner = (path: Pointer): Pointer | null =>
			declaring.reduce<Pointer | null>(
				(best, { from }) => (from !== null && covers(from, path) && from.length > (best?.length ?? 0) ? from : best),
				null
			);

		/** 그 글을 보이는 요소. 직접 가진 글을 먼저 견주고, 없으면 안의 글 전체가 같은 가장 안쪽 요소다 */
		const showing = (key: string, scope: Pointer | null): readonly Seen[] => {
			// 안의 글까지 이으면 내용의 다른 글인 요소는 그 글을 쪼개 보이는 것이다
			const own = (byOwn.get(key) ?? []).filter(
				(seen) => sameOwner(seen.from, scope) && !content.showsOther(keysOf(seen), key) && !isPiece(seen, key)
			);
			if (own.length > 0) return own;
			return (byFull.get(key) ?? []).filter(
				(seen) => sameOwner(seen.from, scope) && !seen.children.some((child) => keysOf(child).full === key) && !isPiece(seen, key)
			);
		};

		/** 그 글을 보이는 요소 가운데 target 안의 칸을 보이는 것. 같은 글이 다른 칸에도 있으면 요소가 놓인 자리로 가리고, 가리지 못하면 걸지 않는다 */
		const showingIn = (target: Pointer, leaf: Leaf, key: string): readonly Seen[] => {
			const scope = owner(leaf.path);
			const elements = showing(key, scope);
			if (elements.length === 0) return elements;
			const same = leaves.filter((other) => other.keys.includes(key) && sameOwner(owner(other.path), scope));
			const written = same.filter((other) => !other.isNumber);
			// 좌표처럼 화면에 보이지 않는 수와 겹친 글은, 그 수까지 보인다고 할 만큼 요소가 많지 않으면 그 수를 빼고 센다
			const shown = leaf.isNumber || elements.length > written.length ? same : written;
			if (shown.every((other) => covers(target, other.path))) return elements;
			const spots = new Map(elements.map((seen): [Seen, Spot] => [seen, spotOf(seen)]));
			// 한 항목을 두 곳에 보여 수가 우연히 맞은 것이면 놓인 꼴이 다르다
			const [first = [], ...rest] = spots.values();
			if (elements.length === shown.length && shown.every((other) => sameList(props, leaf.path, other.path)) && rest.every((spot) => sameShape(spot, first)))
				return elements.filter((_, index) => covers(target, shown[index]?.path ?? []));
			// 목록의 항목은 같은 목록의 다른 항목에서 번호의 차이만큼 떨어져 선 요소다
			const rows = shown.map(({ path }) => ({ path, near: neighbours(path, scope) }));
			const claimed = new Map<Seen, Pointer>();
			const left: typeof rows = [];
			for (const row of rows) {
				const [seen, more] = elements.filter((one) => row.near.length > 0 && row.near.every(({ gap, spot }) => isApart(spots.get(one) ?? [], spot, gap)));
				if (!seen || more) left.push(row);
				else if (claimed.has(seen)) return [];
				else claimed.set(seen, row.path);
			}
			const mine = [...claimed].flatMap(([seen, path]) => (covers(target, path) ? [seen] : []));
			const free = elements.filter((seen) => !claimed.has(seen));
			// 남은 요소가 모두 목록의 다른 항목과 다른 꼴로 놓였으면, 그 항목은 지금 화면에 없는 것이다
			const open = left.filter(({ near }) => free.some((seen) => near.every(({ spot }) => sameShape(spots.get(seen) ?? [], spot))));
			return open.length === free.length && open.every(({ path }) => covers(target, path)) ? [...mine, ...free] : mine;
		};

		/** 같은 목록에서 글이 하나뿐인 다른 항목마다, 그 항목에서 이 칸까지의 번호 차이와 그 항목이 놓인 자리 */
		const neighbours = (path: Pointer, scope: Pointer | null): readonly { readonly gap: number; readonly spot: Spot }[] => {
			const step = listStep(props, path);
			return leaves.flatMap((other) => {
				const [key = ''] = other.whole;
				const gap = Number(path[step]) - Number(other.path[step]);
				if (gap === 0 || uses.get(key) !== 1 || !sameList(props, path, other.path)) return [];
				const [only, more] = showing(key, scope);
				return only && !more ? [{ gap, spot: spotOf(only) }] : [];
			});
		};

		const byField = (target: Pointer, inside: readonly Leaf[]): readonly Seen[] => {
			const chosen = new Set(declaring.filter(({ from }) => from !== null && covers(target, from)));
			const direct = [...chosen];
			for (const leaf of inside) {
				if (direct.some(({ from }) => from !== null && covers(from, leaf.path))) continue;
				const shownAs = (forms: Forms): readonly Seen[] => forms.map((key) => showingIn(target, leaf, key)).find((seen) => seen.length > 0) ?? [];
				const found = shownAs(leaf.whole);
				for (const seen of found.length > 0 ? found : leaf.lines.flatMap(shownAs)) chosen.add(seen);
			}
			return chosen.size < 2 ? [...chosen] : screen.all.filter((seen) => chosen.has(seen));
		};

		const byOrder = (place: OrderPlace, inContent: boolean): readonly Seen[] => {
			let row = screen.children;
			let at: Seen | undefined;
			let siblings = 0;
			for (const step of place.order.steps) {
				const next = row[step - 1];
				siblings = row.filter((seen) => seen.tag === next?.tag).length;
				at = next;
				row = next?.children ?? [];
			}
			const here = at?.tag === place.tag.text ? at : null;
			const kept = here !== null && siblings === place.siblings?.value;
			const { text } = place;
			if (text === null) return here !== null && (kept || place.siblings === null) ? [here] : [];

			const written = (seen: Seen, part: 'own' | 'full'): boolean => ElementText.of(seen[part])?.text === text.text;
			if (here !== null && (kept || place.siblings === null) && (written(here, 'own') || written(here, 'full'))) return [here];
			const tagged = screen.all.filter((seen) => seen.tag === place.tag.text);
			const own = tagged.filter((seen) => written(seen, 'own'));
			const same = own.length > 0 ? own : tagged.filter((seen) => written(seen, 'full') && !seen.children.some((child) => written(child, 'full')));
			// 그 자리의 글이 숫자만 바뀐 것이면, 옮겨진 것인지 올라가는 숫자인지 가릴 수 없다
			if (same.length === 1) return here !== null && kept && digitsApart(here.full, text.text) ? [] : same;
			if (same.length > 1 || here === null || !kept) return [];
			const replaced = !inContent && (texts.has(keysOf(here).own) || texts.has(keysOf(here).full));
			return replaced ? [] : [here];
		};

		return sought.map((one) => {
			if (one === null) return [];
			return 'order' in one ? byOrder(one.order, one.inContent) : byField(one.target, one.leaves);
		});
	};
}

/** 요소가 놓인 자리. 그 요소에서 바깥까지 단계마다 태그와, 형제 가운데 몇째인지다 */
type Spot = readonly { readonly tag: string; readonly nth: number }[];
function spotOf({ element }: Seen): Spot {
	const steps: { tag: string; nth: number }[] = [];
	for (let at: Element | null = element; at !== null; at = at.parentElement) {
		steps.push({ tag: at.localName, nth: [...(at.parentElement?.children ?? [])].indexOf(at) });
	}
	return steps;
}
/** 단계마다 태그가 같은지. 한 목록의 항목은 같은 꼴로 놓인다 */
const sameShape = (a: Spot, b: Spot): boolean => a.length === b.length && a.every(({ tag }, index) => b[index]?.tag === tag);
/** 같은 꼴로 놓인 두 자리가 한 단계에서만 gap 만큼 떨어졌는지 */
function isApart(a: Spot, b: Spot, gap: number): boolean {
	const gaps = a.map(({ nth }, index) => nth - (b[index]?.nth ?? 0)).filter((one) => one !== 0);
	return sameShape(a, b) && gaps.length === 1 && gaps[0] === gap;
}

/** 두 글이 숫자만 다른지 */
function digitsApart(a: string, b: string): boolean {
	const shape = (text: string): string => keyOf(text).replace(/\d[\d.,]*/g, '#');
	return /\d/.test(b) && shape(a) === shape(b);
}
