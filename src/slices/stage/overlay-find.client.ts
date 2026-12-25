import { FieldPlace, type Adjustment, type OrderPlace } from './overlay.model.ts';
import { FieldPath, type ElementText } from './overlay.values.ts';
import {
	holdersOf, keyOf, matching, mayBeCut, plainOf, shapesOf, undressedOf, writtenForms, type Forms, type Holder, type Holders, type Shapes
} from './same-text.values.ts';
import type { SceneProps } from './scene-input.values.ts';

// 덧씌운 값이 걸릴 요소를 찾는다. 화면의 글을 구간의 내용(props)과 견주므로 화면의 자리가 밀려도 따라간다. 엉뚱한 요소에 걸릴 수
// 있으면 걸지 않는다. 한 번 찾을 때 요소마다 글을 한 번만 읽는다.

/** 화면에 있는 요소 하나. own 은 요소가 직접 가진 글, full 은 그 안의 글 전체다. spaced 는 full 에서 안의 요소마다 사이를 띄운 것이다 */
export type Seen = {
	readonly element: Element;
	readonly tag: string;
	readonly own: string;
	readonly full: string;
	readonly spaced: string;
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
		let spaced = '';
		// 바깥 요소가 안쪽보다 앞에 오게 자리를 먼저 잡는다
		all.length++;
		for (const node of element.childNodes) {
			if (node instanceof Text) {
				own += node.data;
				full += node.data;
				spaced += node.data;
			} else if (node instanceof Element) {
				const child = visit(node, from);
				children.push(child);
				own += ' ';
				full += child.tag === 'br' ? ' ' : child.full;
				spaced += ` ${child.spaced} `;
			}
		}
		const silent = SILENT.has(tag);
		const seen: Seen = {
			element, tag, own: silent ? '' : own, full: silent ? '' : full, spaced: silent ? '' : spaced, from, declares: path instanceof FieldPath, children
		};
		all[place] = seen;
		return seen;
	};
	return { children: [...root.children].map((element) => visit(element, null)), all };
}

/** 글을 직접 가진 요소인지 */
export const hasOwnText = (seen: Seen): boolean => seen.own.trim() !== '';

// ---------- 내용 ----------

/** 내용의 글이나 수 하나. keys 는 온 글과 줄마다의 꼴 모두다 */
export type Leaf = Shapes & { readonly path: Pointer; readonly text: string; readonly isNumber: boolean; readonly keys: readonly string[] };

export const leavesOf = (value: unknown, path: Pointer = []): Leaf[] => {
	if (typeof value === 'string' || typeof value === 'number') {
		const text = String(value);
		const { whole, lines } = shapesOf(text);
		return whole.length === 0 ? [] : [{ path, text, isNumber: typeof value === 'number', whole, lines, keys: [...new Set([whole, ...lines].flat())] }];
	}
	if (typeof value !== 'object' || value === null) return [];
	return Object.entries(value).flatMap(([name, child]) => leavesOf(child, [...path, name]));
};

/** 화면의 글을 내용의 글과 견주는 두 꼴. plain 은 쪼개 그린 글을 알아보는 꼴이고, spaced 는 곁에 붙인 번호를 떼어 볼 글이다 */
export type TextKeys = { readonly full: string; readonly plain: string; readonly spaced: string };

export const textKeys = (text: string, spaced = text): TextKeys => {
	const full = keyOf(text);
	return { full, plain: plainOf(full), spaced };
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
		showsOther: ({ full, plain, spaced }, key) => {
			if (full !== key && exact.has(full)) return true;
			// 안의 요소로 끊긴 글을 이어 붙인 key 는 어디에도 그대로 들어 있지 않다
			const isJoined = !full.includes(key);
			// 번호나 따옴표를 붙여 그린 글도 그 글이다. 숫자로 시작하는 글은 plain 에서 그 숫자까지 빠진다
			const keys = [key, ...undressedOf(key)];
			if (undressedOf(spaced).some((one) => exact.has(one) && !keys.includes(one) && (isJoined || keys.some((inner) => one.includes(inner))))) return true;
			const wanted = plainOf(key);
			return plain !== wanted && (isJoined || plain.includes(wanted)) && plains.has(plain);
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
export const mentions = (value: unknown, { text }: ElementText): boolean => {
	const matches = matching(writtenForms(text), text);
	return leavesOf(value).some((leaf) => leaf.keys.some(matches));
};

/** 그 자리에서 가장 안쪽 목록의 번호가 놓인 토막. 목록 안이 아니면 -1 이다 */
export const listStep = (props: SceneProps, path: Pointer): number =>
	path.findLastIndex((name, index) => /^\d+$/.test(name) && Array.isArray(valueAt(props, path.slice(0, index))));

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

/** 글마다 그 글을 가진 것. 하나가 글을 여럿 가질 수 있다 */
const groupBy = <Item>(items: readonly Item[], textsOf: (item: Item) => Iterable<string>): ReadonlyMap<string, readonly Item[]> => {
	const groups = new Map<string, Item[]>();
	for (const item of items) {
		for (const text of textsOf(item)) {
			const group = groups.get(text);
			if (group) group.push(item);
			else if (text !== '') groups.set(text, [item]);
		}
	}
	return groups;
};

/** 같은 것을 다시 물으면 앞서 낸 답을 준다 */
const remembering = <Key, Answer>(make: (key: Key) => Answer): ((key: Key) => Answer) => {
	const answers = new Map<Key, { readonly answer: Answer }>();
	return (key) => {
		const known = answers.get(key) ?? { answer: make(key) };
		answers.set(key, known);
		return known.answer;
	};
};

/** 자리 여럿을 모두 품는 가장 안쪽 자리 */
const aroundAll = (paths: readonly Pointer[]): Pointer =>
	paths.reduce((outer, path) => {
		const apart = outer.findIndex((name, index) => path[index] !== name);
		return apart === -1 ? outer : outer.slice(0, apart);
	});

/** 요소가 직접 가진 글과 안의 글 전체를 견주는 꼴 */
type Keys = TextKeys & { readonly own: string };

/** 화면을 읽은 것에서 항목마다 값을 걸 요소를 찾는다. 항목의 차례이고, 찾지 못한 항목은 빈 목록이다. 요소는 문서 차례다 */
export type FindAdjusted = (screen: ScreenReading) => readonly (readonly Seen[])[];

/** 자식 차례에 적어 둔 글과 그 글이 든 칸. keys 는 화면에서 그 글로 보는 꼴이다 */
type Wanted = Holders<Leaf> & { readonly text: string; readonly keys: readonly string[]; matches(key: string): boolean };

/** 화면을 보지 않고 정해지는 것. 자식 차례와 그 글, 또는 지금 가리키는 칸과 그 안의 글이다. 가리키는 칸이 없으면 null 이다 */
type Sought =
	| { readonly order: OrderPlace; readonly wanted: Wanted | null }
	| { readonly target: Pointer; readonly leaves: readonly Leaf[] }
	| null;

/** 그 칸이나 줄을 보이는 꼴 */
const shownAs = ({ cell, line }: Holder<Leaf>): Forms => (line === null ? cell.whole : cell.lines[line] ?? []);

/** 구간 하나의 찾는 함수. props 는 그 구간이 그리는 내용이고 한 번만 읽는다 */
export function createFinder(adjust: readonly Pick<Adjustment, 'place'>[], props: SceneProps): FindAdjusted {
	const leaves = leavesOf(props.entries);
	const content = contentTexts(leaves);
	const letters = leaves.filter((leaf) => !leaf.isNumber);
	const texts = new Set(letters.flatMap((leaf) => leaf.keys));
	const written = contentTexts(letters);
	/** 견주는 꼴마다 그 글이 든 칸 */
	const holding = groupBy(leaves, (leaf) => leaf.keys);
	const wantedIn = ({ text }: ElementText): Wanted => {
		const holders = holdersOf(leaves, text);
		// 내용의 글 하나는 표시째 그려도, 표시를 걷고 그려도 같은 글이다
		const keys = [...new Set([...writtenForms(text), ...holders.exact.flatMap(shownAs)])];
		return { ...holders, text, keys, matches: matching(keys, text) };
	};
	const sought = adjust.map(({ place }): Sought => {
		if (!(place instanceof FieldPlace)) return { order: place, wanted: place.text && wantedIn(place.text) };
		const target = currentPath(props, place);
		return target === null ? null : { target, leaves: leaves.filter((leaf) => covers(target, leaf.path)) };
	});

	return (screen) => {
		const keys = new Map(screen.all.map((seen): [Seen, Keys] => [seen, { own: keyOf(seen.own), ...textKeys(seen.full, seen.spaced) }]));
		const keysOf = (seen: Seen): Keys => keys.get(seen) ?? { own: '', full: '', plain: '', spaced: '' };
		const byOwn = groupBy(screen.all, (seen) => [keysOf(seen).own]);
		const byFull = groupBy(screen.all, (seen) => [keysOf(seen).full]);
		const declaring = screen.all.filter((seen) => seen.declares);
		/** 요소마다, 그 요소를 품고 내용의 글 하나를 통째로 보이는 요소의 글. 장면이 칸의 자리를 따로 적은 요소에서는 새로 센다 */
		const around = new Map<Seen, readonly Keys[]>();
		for (const seen of screen.all) {
			const text = keysOf(seen);
			const outer = around.get(seen) ?? [];
			const next = content.shows(text) ? [...outer, text] : outer;
			for (const child of seen.children) around.set(child, sameOwner(child.from, seen.from) ? next : []);
		}
		/** 그 글이 든 칸이 모두 homes 의 것인지 */
		const isAtHome = ({ full, spaced }: Keys, homes: readonly Leaf[]): boolean => {
			const cells = homes.length === 0 ? [] : [full, ...undressedOf(spaced)].flatMap((key) => holding.get(key) ?? []);
			return cells.length > 0 && cells.every((cell) => homes.includes(cell));
		};
		/** 내용의 다른 글을 쪼개 그린 조각인지. homes 는 key 가 그 한 줄인 칸이고, 그 칸의 온 글은 다른 글이 아니다 */
		const isPiece = (seen: Seen, key: string, homes: readonly Leaf[] = []): boolean =>
			(around.get(seen) ?? []).some((text) => content.showsOther(text, key) && !isAtHome(text, homes));

		/** 장면이 적은 자리 가운데 그 칸을 품은 가장 안쪽 것. 그 칸의 글은 그 요소 안에만 있다 */
		const owner = remembering(({ path }: Leaf): Pointer | null =>
			declaring.reduce<Pointer | null>(
				(best, { from }) => (from !== null && covers(from, path) && from.length > (best?.length ?? 0) ? from : best),
				null
			)
		);

		/** 내용의 다른 글을 보이는 요소들을 모은 묶음인지. 이어 붙인 글이 우연히 같을 수 있다: 목록 [전력, 효율] 과 제목 「전력 효율」 */
		const isGathered = (seen: Seen, key = keysOf(seen).full): boolean => {
			const parts = seen.children.map((child) => ({ child, text: keysOf(child).full })).filter(({ text }) => text !== '');
			return keysOf(seen).own === '' && parts.length > 1 &&
				parts.every(({ child, text }) => holding.get(text)?.some(({ whole }) => !whole.includes(key)) || isGathered(child, key));
		};

		/** 그 글을 보이는 요소. 직접 가진 글을 먼저 견주고, 없으면 안의 글 전체가 같은 가장 안쪽 요소다 */
		const elementsOf = (key: string, scope: Pointer | null): readonly Seen[] => {
			// 안의 글까지 이으면 내용의 다른 글인 요소는 그 글을 쪼개 보이는 것이다
			const own = (byOwn.get(key) ?? []).filter(
				(seen) => sameOwner(seen.from, scope) && !content.showsOther(keysOf(seen), key) && !isPiece(seen, key)
			);
			if (own.length > 0) return own;
			return (byFull.get(key) ?? []).filter(
				(seen) => sameOwner(seen.from, scope) && !seen.children.some((child) => keysOf(child).full === key) && !isPiece(seen, key) && !isGathered(seen)
			);
		};

		/** 한 범위에서 그 글을 보이는 요소와, 그 글이 든 칸을 모두 품는 자리. 같은 글이 많아도 글마다 한 번만 센다 */
		const showing = remembering((scope: Pointer | null) =>
			remembering((key: string) => {
				const elements = elementsOf(key, scope);
				if (elements.length === 0) return null;
				const same = (holding.get(key) ?? []).filter((leaf) => owner(leaf) === scope);
				const written = same.filter((leaf) => !leaf.isNumber);
				const every = aroundAll(same.map(({ path }) => path));
				// 좌표처럼 화면에 보이지 않는 수와 겹친 글은, 그 수까지 보인다고 할 만큼 요소가 많지 않으면 그 수를 빼고 센다
				return { elements, every, letters: elements.length > written.length ? every : aroundAll(written.map(({ path }) => path)) };
			})
		);

		/** 그 글을 보이는 요소. 같은 글이 target 밖의 칸에도 있으면 어느 칸을 보이는 요소인지 모르므로 걸지 않는다 */
		const showingIn = (target: Pointer, leaf: Leaf, key: string): readonly Seen[] => {
			const shown = showing(owner(leaf))(key);
			return shown !== null && covers(target, leaf.isNumber ? shown.every : shown.letters) ? shown.elements : [];
		};

		const byField = (target: Pointer, inside: readonly Leaf[]): readonly Seen[] => {
			// 같은 글은 같은 묶음을 주므로 묶음째 모은다
			const groups = new Set<readonly Seen[]>([declaring.filter(({ from }) => from !== null && covers(target, from))]);
			for (const leaf of inside) {
				const scope = owner(leaf);
				if (scope !== null && covers(target, scope)) continue;
				const shownAs = (forms: Forms): readonly Seen[] => forms.map((key) => showingIn(target, leaf, key)).find((seen) => seen.length > 0) ?? [];
				const found = shownAs(leaf.whole);
				for (const group of found.length > 0 ? [found] : leaf.lines.map(shownAs)) groups.add(group);
			}
			const chosen = new Set([...groups].flat());
			return chosen.size < 2 ? [...chosen] : screen.all.filter((seen) => chosen.has(seen));
		};

		const undressed = remembering((seen: Seen) => undressedOf(seen.spaced));
		/** 태그가 같고 온 글이 맞는 요소. 같은 글을 겹겹이 담았으면 가장 안쪽이다 */
		const innermost = (tag: string, from: Iterable<Seen>, isWhole: (seen: Seen) => boolean): Seen[] => {
			const holds = (seen: Seen): boolean => seen.children.some((child) => isWhole(child) && (child.tag === tag || holds(child)));
			return [...from].filter((seen) => seen.tag === tag && isWhole(seen) && !holds(seen));
		};

		/** 적어 둔 글을 온 글로 보이거나 직접 가진 요소. 안의 글까지 이으면 내용의 다른 글인 요소는 그 글을 보이는 것이 아니다 */
		const isShowing = (seen: Seen, { matches }: Wanted): boolean => {
			const { own, full } = keysOf(seen);
			return matches(full) || (matches(own) && !content.showsOther(keysOf(seen), own));
		};
		/** 칸에 있는 글이면, 다른 칸의 글을 쪼갠 조각이나 다른 칸의 글을 모은 묶음은 그 글이 아니다 */
		const isItself = (seen: Seen, key: string, holders: readonly Holder<Leaf>[]): boolean =>
			!isGathered(seen) && !isPiece(seen, key, holders.flatMap(({ cell, line }) => (line === null ? [] : [cell])));
		const showingText = (tag: string, wanted: Wanted): readonly Seen[] => {
			const { keys, matches, text, exact } = wanted;
			const isWhole = (seen: Seen): boolean => matches(keysOf(seen).full);
			const near = new Set(mayBeCut(text) ? screen.all : keys.flatMap((key) => [...(byOwn.get(key) ?? []), ...(byFull.get(key) ?? [])]));
			const own = [...near].filter((seen) => seen.tag === tag && !isWhole(seen) && isShowing(seen, wanted));
			return [...innermost(tag, near, isWhole), ...own]
				.filter((seen) => exact.length === 0 || isItself(seen, isWhole(seen) ? keysOf(seen).full : keysOf(seen).own, exact));
		};
		/** 그 칸의 글을 그대로, 또는 번호나 따옴표를 붙여 보이는 요소 */
		const showingCell = (tag: string, holder: Holder<Leaf>): readonly Seen[] => {
			const forms = new Set(shownAs(holder));
			return innermost(tag, screen.all, (seen) => forms.has(keysOf(seen).full) || undressed(seen).some((key) => forms.has(key)))
				.filter((seen) => isItself(seen, keysOf(seen).full, [holder]));
		};

		/** 적힌 자리에 내용의 다른 글이 들어와 있는지. 숫자만 다르면 올라가는 숫자로 보지만, 번호를 붙여 그린 글끼리는 다른 항목이다 */
		const holdsOther = (here: Seen, { text, dressed, alike }: Wanted): boolean => {
			const { own, full } = keysOf(here);
			if (texts.has(own) || texts.has(full)) return true;
			// 비운 칸의 요소도 다른 글의 것이다
			if (!SIGNS.test(full) && SIGNS.test(text) && hasBlank(props.entries)) return true;
			const isDressed = undressed(here).some((key) => texts.has(key));
			if (!isDressed && !written.shows(keysOf(here)) && !written.shows(textKeys(here.own)) && !isPiece(here, full)) return false;
			return !digitsApart(here.full, text) || (isDressed && dressed.length + alike.length > 0);
		};

		const byOrder = (place: OrderPlace, wanted: Wanted | null): readonly Seen[] => {
			// 어느 요소의 값인지 잃은 값이다
			if (place.siblings?.value === 0) return [];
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
			// 형제의 수를 적지 않은 값은 자리가 밀렸는지 알 수 없어, 그 자리를 믿지 않고 글로만 찾는다
			const kept = siblings === place.siblings?.value ? here : null;
			if (wanted === null) return here !== null && (kept !== null || place.siblings === null) ? [here] : [];

			if (kept !== null && isShowing(kept, wanted)) return [kept];
			const [holder, ...others] = [...wanted.exact, ...wanted.dressed];
			const alike = showingText(place.tag.text, wanted);
			const shown = alike.length === 0 && holder && others.length === 0 && !holder.cell.isNumber ? showingCell(place.tag.text, holder) : alike;
			if (kept !== null && shown.includes(kept)) return [kept];
			const [only] = shown;
			if (only) {
				// 그 글이 내용의 여러 칸에 있으면 지금 보이는 하나는 다른 칸의 글일 수 있다. 그 자리의 글이 숫자만 바뀐 것이면, 옮겨진 것인지
				// 올라가는 숫자인지 가릴 수 없다
				return shown.length > 1 || others.length > 0 || (kept !== null && digitsApart(kept.full, wanted.text)) ? [] : [only];
			}
			return kept === null || holdsOther(kept, wanted) ? [] : [kept];
		};

		return sought.map((one) => {
			if (one === null) return [];
			return 'order' in one ? byOrder(one.order, one.wanted) : byField(one.target, one.leaves);
		});
	};
}

/** 글자나 숫자가 있는지 */
const SIGNS = /[\p{L}\p{N}]/u;
const hasBlank = (value: unknown): boolean =>
	typeof value === 'string' ? keyOf(value) === '' : typeof value === 'object' && value !== null && Object.values(value).some(hasBlank);

/** 두 글이 숫자만 다른지 */
function digitsApart(a: string, b: string): boolean {
	const shape = (text: string): string => keyOf(text).replace(/\d[\d.,]*/g, '#');
	return /\d/.test(b) && shape(a) === shape(b);
}
