// 구간에 덧씌운 값(adjust). 검사가 보는 것과, 구간의 내용이 바뀔 때 값이 요소를 따라가는 규칙이다.
import { movedMarks, splitMarks, type TextMark, type TextSteps } from './emphasis.values.ts';
import { InvalidValue } from './deck-id.values.ts';
import { Position } from './progress.values.ts';
import { isJsonObject, MAX_NESTING, PropValue, type JsonValue, type Props } from './props.values.ts';
import { bareOf, holdersOf, shapesOf, writtenAs, type Holder, type Holders, type Shapes } from './same-text.values.ts';

/** 읽은 항목. 덧씌울 값은 여기서 보지 않고 그대로 옮긴다 */
type Item = { at: string; text?: string | undefined; tag?: string | undefined; of?: number | undefined };
export type Path = readonly string[];

const POINTER = /^(?:\/(?:[^~/]|~[01])*)+$/;
const INDEX = /^(?:0|[1-9]\d*)$/;

/** 칸의 자리(JSON 포인터)의 토막. 자식 차례면 null */
export const pathOf = (at: string): Path | null =>
	at.startsWith('/') ? at.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~')) : null;
export const pointerOf = (path: readonly (string | number)[]): string =>
	path.map((key) => `/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
/** inner 가 outer 이거나 그 안의 자리인지 */
export const covers = (outer: Path, inner: Path): boolean => outer.every((key, index) => inner[index] === key);
const samePath = (a: Path, b: Path): boolean => a.length === b.length && covers(a, b);

const stepInto = (value: JsonValue | undefined, key: string): JsonValue | undefined => {
	if (typeof value !== 'object' || value === null) return undefined;
	if (Array.isArray(value)) return INDEX.test(key) ? value[Number(key)] : undefined;
	return Object.hasOwn(value, key) ? value[key] : undefined;
};
const valueAt = (props: Props, path: Path): JsonValue | undefined => path.reduce<JsonValue | undefined>(stepInto, props.json);
/** 그 자리의 목록에 든 항목 수. 적지 않은 목록은 0 이다 */
const countAt = (props: Props, path: Path): number => {
	const list = valueAt(props, path);
	return Array.isArray(list) ? list.length : 0;
};

/** 내용에 든 글이나 수 하나 */
type Cell = Shapes & { readonly path: Path; readonly value: string | number };
/** 글이 든 칸, 또는 여러 줄 글의 한 줄 */
type Spot = { readonly path: Path; readonly line: number | null };
const cellsIn = (props: Props, path: Path = []): Cell[] => {
	const value = valueAt(props, path);
	if (typeof value === 'string' || typeof value === 'number') return [{ path, value, ...shapesOf(String(value)) }];
	// 판독기가 거절할 만큼 깊은 값은 내려가지 않는다. 연산이 준 내용은 아직 검사하기 전이다
	if (typeof value !== 'object' || value === null || path.length > MAX_NESTING) return [];
	return Object.keys(value).flatMap((key) => cellsIn(props, [...path, key]));
};
const linesAt = (props: Props, path: Path): string[] => {
	const value = valueAt(props, path);
	return typeof value === 'string' || typeof value === 'number' ? bareOf(String(value)).split('\n') : [];
};
/** 그 칸이나 줄을 자리에 적는 꼴. 무대는 표시가 있든 없든 같은 글로 보므로 강조 표시는 걷고 적는다 */
const textAt = (props: Props, { path, line }: Spot): string => {
	const lines = linesAt(props, path);
	return writtenAs(line === null ? lines.join('\n') : lines[line] ?? '');
};
const spotOf = ({ cell: { path }, line }: Holder<Cell>): Spot => ({ path, line });
/** path 안에서 그 글이 놓인 자리 */
const spotsOf = (props: Props, text: string, path: Path = []): Spot[] => holdersOf(cellsIn(props, path), text).exact.map(spotOf);
/**
 * 자식 차례로 적은 글이 든 글 칸. 장면이 만든 수(축의 눈금)는 수 칸의 수와 우연히 같을 수 있어 수 칸은 세지 않는다. 무대가 화면의 요소를 찾을
 * 때도 같은 답을 낸다
 */
export const textHolders = (props: Props, text: string): Holders<Cell> =>
	holdersOf(cellsIn(props).filter(({ value }) => typeof value === 'string'), text);
const textSpots = (props: Props, text: string): Spot[] => {
	const { exact, dressed, alike } = textHolders(props, text);
	return [...exact, ...dressed, ...alike].map(spotOf);
};
/** 두 글이 저마다 다른 칸에 놓였는지. 어느 칸인지 모르는 글이 있으면 다르다고 하지 않는다 */
const apart = (a: readonly Spot[], b: readonly Spot[]): boolean =>
	a.length > 0 && b.length > 0 &&
	!a.some((one) => b.some((other) => samePath(one.path, other.path) && (one.line === null || other.line === null || one.line === other.line)));

/** 가장 안쪽 목록의 번호가 놓인 토막. 목록 안이 아니면 -1 */
const listStep = (props: Props, path: Path): number =>
	path.findLastIndex((key, index) => INDEX.test(key) && Array.isArray(valueAt(props, path.slice(0, index))));

/**
 * 칸의 자리가 지금 가리키는 칸이나 항목. 없으면 null 이다. 목록의 항목은 적어 둔 글로도 찾는다: 그 번호의 글이 다르면 같은 목록에서
 * 그 글의 하나뿐인 항목이다
 */
const locate = ({ text }: Item, path: Path, props: Props): Path | null => {
	const step = listStep(props, path);
	if (text === undefined || step === -1) return valueAt(props, path) === undefined ? null : path;
	const shows = (at: Path): boolean => spotsOf(props, text, at).length > 0;
	if (shows(path)) return path;
	const found = Array.from({ length: countAt(props, path.slice(0, step)) }, (_, index) => path.with(step, String(index))).filter(shows);
	return found.length === 1 ? (found[0] ?? null) : null;
};

/** 빈 글이면 열쇠를 뺀다 */
const withText = (item: Item, text: string): Item => {
	const next: Item = { ...item, text };
	if (text === '') delete next.text;
	return next;
};

/** 어느 글의 값인지 잃은 값. 무대는 어디에도 걸지 않는다. 사람이 되돌리거나 그 요소에 다시 적을 때까지 남는다 */
const lost = (item: Item): Item => ({ ...item, of: 0 });
export const isLost = ({ of }: { readonly of?: number | undefined }): boolean => of === 0;

type Step = { readonly insert: number; readonly count: number } | { readonly remove: readonly number[] } | { readonly move: readonly [number, number] };
const isIndex = (raw: unknown): raw is number => typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;
const stepOf = ({ insert, count = 1, remove, move }: Readonly<Record<string, unknown>>): Step | null => {
	if (isIndex(insert)) return isIndex(count) && count > 0 ? { insert, count } : null;
	// 뺀 번호는 빼기 전의 것이고 커지는 차례로 적는다
	const gone: unknown[] = Array.isArray(remove) ? remove : [remove];
	if (gone.length && gone.every(isIndex)) return gone.every((index, at) => !at || index > gone[at - 1]) ? { remove: gone } : null;
	if (!Array.isArray(move) || move.length !== 2) return null;
	const [from, to]: unknown[] = move;
	return isIndex(from) && isIndex(to) ? { move: [from, to] } : null;
};

/** 목록 하나에서 끼우거나 빼거나 옮긴 항목 */
export class ListShift {
	declare private readonly nominal: void;
	private constructor(
		private readonly at: Path,
		private readonly step: Step
	) {}

	static parse(raw: unknown): ListShift | InvalidValue {
		if (!isJsonObject(raw)) return new InvalidValue();
		const many = Object.hasOwn(raw, 'insert') && Object.hasOwn(raw, 'count');
		if (Object.keys(raw).length !== (many ? 3 : 2)) return new InvalidValue();
		const { at } = raw;
		const path = typeof at === 'string' && POINTER.test(at) ? pathOf(at) : null;
		const step = stepOf(raw);
		return path && step ? new ListShift(path, step) : new InvalidValue();
	}

	/** 앞뒤 내용의 항목 수가 이 변경과 맞는지. 맞지 않으면 어느 항목이 어디로 갔는지 알 수 없다 */
	fits(before: Props, after: Props): boolean {
		const count = countAt(before, this.at);
		const next = countAt(after, this.at);
		if ('insert' in this.step) return next === count + this.step.count && this.step.insert <= count;
		if ('remove' in this.step) return next === count - this.step.remove.length && this.step.remove.every((index) => index < count);
		return next === count && this.step.move.every((index) => index < count);
	}

	/** 그 자리가 이 목록의 항목이나 그 안인지 */
	holds(path: Path): boolean {
		return path.length > this.at.length && covers(this.at, path);
	}

	/** 변경 뒤의 자리. 지운 항목이면 null */
	after(path: Path): Path | null {
		const index = path[this.at.length] ?? '';
		if (!this.holds(path) || !INDEX.test(index)) return path;
		const next = this.indexAfter(Number(index));
		return next === null ? null : path.with(this.at.length, String(next));
	}

	private indexAfter(index: number): number | null {
		if ('insert' in this.step) return index >= this.step.insert ? index + this.step.count : index;
		if ('remove' in this.step) {
			const { remove } = this.step;
			return remove.includes(index) ? null : index - remove.filter((gone) => gone < index).length;
		}
		const [from, to] = this.step.move;
		if (index === from) return to;
		const rest = index > from ? index - 1 : index;
		return rest >= to ? rest + 1 : rest;
	}
}

/** 여러 줄인 글에서 그 줄이 뒤에 놓이는 줄. 지운 줄이면 null, 가릴 수 없으면 undefined */
function lineAfter(before: readonly string[], after: readonly string[], line: number): number | null | undefined {
	const most = Math.min(before.length, after.length);
	let head = 0;
	while (head < most && before[head] === after[head]) head++;
	let tail = 0;
	while (tail < most - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
	if (line < head) return line;
	if (line >= before.length - tail) return line + after.length - before.length;
	if (after.length === head + tail) return null;
	return after.length === before.length ? line : undefined;
}

/** 구간 하나의 내용이 바뀐 것. list 는 함께 끼우거나 빼거나 옮긴 항목이다 */
class PropsChange {
	declare private readonly nominal: void;
	constructor(
		readonly before: Props,
		readonly after: Props,
		private readonly list: ListShift | null
	) {}

	/** 앞의 자리가 뒤에서 놓이는 곳. 지운 항목이면 null, 어디로 갔는지 알 수 없으면 undefined */
	moved(path: Path): Path | null | undefined {
		if (this.list?.holds(path)) return this.list.after(path);
		// 끼우거나 빼거나 옮긴 항목을 듣지 못했으면, 같은 번호가 같은 항목이라고 할 수 없다
		const lost = path.some((key, index) => this.isRearranged(path.slice(0, index), Number(key)));
		return lost ? undefined : path;
	}

	/** 목록에서 그 번호의 항목이 다른 번호로 갔을 수 있는지. 항목 수가 달라졌거나, 앞의 항목 하나가 다른 번호에 가 있다 */
	private isRearranged(at: Path, index: number): boolean {
		if (!Array.isArray(valueAt(this.before, at))) return false;
		const [before = [], after = []] = [this.before, this.after].map((props) => {
			const list = valueAt(props, at);
			return Array.isArray(list) ? list.map((item) => JSON.stringify(item)) : [];
		});
		if (before.length !== after.length) return true;
		return after[index] !== before[index] && before.some((one, from) => after[from] !== one && after.some((item, to) => item === one && before[to] !== one));
	}

	/** 앞의 글이 뒤에서 놓이는 곳. 지운 글이면 null, 어디로 갔는지 알 수 없으면 undefined */
	spotAfter({ path, line }: Spot): Spot | null | undefined {
		const next = this.moved(path);
		if (!next || line === null) return next && { path: next, line };
		const at = lineAfter(linesAt(this.before, path), linesAt(this.after, next), line);
		return typeof at === 'number' ? { path: next, line: at } : at;
	}

	/** 글 칸이 옮겨지거나 지워졌거나, 그 글의 줄 수가 달라졌는지. 그 뒤로는 같은 차례에 다른 글이 설 수 있다 */
	shiftsText(): boolean {
		return cellsIn(this.before).some(({ path, value }) => {
			const next = this.moved(path);
			return typeof value === 'string' && (!next || !samePath(next, path) || linesAt(this.before, path).length !== linesAt(this.after, next).length);
		});
	}
}

/** 칸의 자리로 적은 항목을 따라간다. 지운 항목이면 null, 어느 항목인지 가릴 수 없으면 undefined */
function followField(item: Item, path: Path, change: PropsChange): Item | null | undefined {
	// 글을 적지 않은 값은 번호로만 따라간다. 항목의 갈래가 바뀌어 지금은 없는 칸이어도 항목과 함께 옮기고 지운다
	const here = item.text === undefined ? path : locate(item, path, change.before);
	if (here === null) return undefined;
	const next = change.moved(here);
	if (!next) return next;
	const placed = samePath(next, path) ? item : { ...item, at: pointerOf(next) };
	if (item.text === undefined) return placed;
	const [spot] = spotsOf(change.before, item.text, here);
	if (!spot || spotsOf(change.after, item.text, next).length > 0) return placed;
	const after = change.spotAfter(spot);
	return withText(placed, after ? textAt(change.after, after) : '');
}

/** 글 하나를 보이는 요소의 태그. 이 태그에 글을 적지 않은 값은 follow 가 글을 뺀 것이다 */
const TEXT_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'span', 'b', 'strong', 'em', 'i', 'small', 'blockquote', 'figcaption', 'td', 'th', 'text', 'tspan']);

/** 장면이 번호나 따옴표를 붙여 그린 글은 그 안의 옛 글만 새 글로 바꾼다. 옛 글이 그대로 들어 있지 않으면 고치지 않는다 */
function rewritten(text: string, was: string, now: string): string {
	const at = was === '' ? -1 : text.lastIndexOf(was);
	return now === '' || at === -1 ? now && text : writtenAs(text.slice(0, at) + now + text.slice(at + was.length));
}

/**
 * 자식 차례로 적은 항목을 따라간다. 지운 항목이면 null 이다. 그 글이 든 칸의 수로만 정한다. 항목의 수나 차례가 맞는 것은 그 항목이라는
 * 증거가 아니다. alone 이면 같은 차례에 적은 값이 이것뿐이다.
 * 한 칸이면 그 칸을 따라간다. 옮겨진 뒤에는 적힌 차례가 낡았으므로 형제 수를 빼 글로만 찾게 한다. 여러 칸이면 그 칸들이 모두 제자리에
 * 있을 때만 따라가고, 일부의 글만 바뀌었으면 글을 빼 차례와 형제 수로 찾게 한다. 그 밖에는 어느 글의 값인지 잃은 값이다
 */
function followOrder(item: Item, change: PropsChange, alone: boolean): Item | null {
	const { text } = item;
	if (isLost(item)) return item;
	if (text === undefined) return item.of !== undefined && TEXT_TAGS.has(item.tag ?? '') && change.shiftsText() ? lost(item) : item;
	const { before, after } = change;
	const { exact } = textHolders(before, text);
	const spots = textSpots(before, text);
	const nexts = spots.map((spot) => change.spotAfter(spot));
	const isMoved = nexts.some((next, index) => next?.line !== spots[index]?.line || !next || !samePath(next.path, spots[index]?.path ?? []));
	if (isMoved && spots.length > 1) return lost(item);
	const texts = nexts.flatMap((next, index) => {
		const spot = spots[index];
		if (!next || !spot) return [];
		const [was, now] = [textAt(before, spot), textAt(after, next)];
		return [was === now ? text : exact.length > 0 ? now : rewritten(text, was, now)];
	});
	const [first, ...rest] = texts;
	if (isMoved) {
		if (nexts[0] === null) return null;
		// 어디로 갔는지 모르면 옛 글로 찾는다. 그 글이 남아 있지 않으면 나중에 같은 글을 적은 칸에 걸리지 않게 한다
		const found = first ?? (textSpots(after, text).length > 0 ? text : '');
		if (found === '') return lost(item);
		const next = withText(item, found);
		delete next.of;
		return next;
	}
	if (first === undefined || (first !== '' && rest.every((one) => one === first))) return first === undefined || first === text ? item : withText(item, first);
	// 차례만으로 가릴 수 없으면 옛 글을 남겨 두지 않는다. 그 글을 보이는 다른 요소에 걸린다
	return alone && item.of !== undefined ? withText(item, '') : lost(item);
}

/** 요소 하나의 값을 같은 장면의 다른 구간에 적는 것. values 가 null 이면 지운다 */
export class Spread {
	declare private readonly nominal: void;
	private constructor(
		readonly place: Item,
		readonly values: Readonly<Record<string, unknown>> | null
	) {}

	static of(place: Item, values: Readonly<Record<string, unknown>> | null): Spread {
		return new Spread(place, values);
	}

	/** 받는 구간에 적을 자리. 그 칸이나 항목이 없으면 null. source 는 값을 가져온 구간의 내용이다 */
	placeIn(source: Props, target: Props): Item | null {
		const path = pathOf(this.place.at);
		if (path === null) {
			const order = { ...this.place };
			delete order.text;
			delete order.of;
			return order;
		}
		const here = locate(this.place, path, source) ?? path;
		const value = valueAt(target, here);
		if (value === undefined) return null;
		const [spot] = this.place.text === undefined ? [] : spotsOf(source, this.place.text, here);
		const same = spot ? textAt(target, spot) : '';
		// 항목의 글을 함께 적어야 받는 구간에서 차례가 바뀌어도 찾는다. 매체의 이름은 화면에 보이는 글이 아니다
		const whole = listStep(target, here) === -1 || PropValue.of(value).isMediaRef() ? '' : textAt(target, { path: here, line: null });
		return withText({ at: pointerOf(here) }, same || whole);
	}
}

/** 한 차례에 선 두 요소의 글이 같아지면 어느 쪽의 값인지 가릴 수 없다. 글이 바뀐 쪽을 옛 글로 되돌려 잃은 값으로 둔다 */
function settled(items: readonly Item[], nexts: readonly (Item | null | undefined)[]): readonly (Item | null | undefined)[] {
	const isTwin = (index: number): boolean => {
		const [one, was] = [nexts[index], items[index]];
		return !!one && !!was && pathOf(one.at) === null && one.text !== was.text &&
			nexts.some((other, at) => at !== index && other?.at === one.at && other.text === one.text);
	};
	const index = nexts.findIndex((_, at) => isTwin(at));
	const was = items[index];
	return was ? settled(items, nexts.with(index, lost(was))) : nexts;
}

function followPlaces(items: readonly Item[], change: PropsChange) {
	const nexts = items.map((item) => {
		const path = pathOf(item.at);
		const alone = items.every((other) => other === item || other.at !== item.at);
		return path === null ? followOrder(item, change, alone) : followField(item, path, change);
	});
	return settled(items, nexts);
}

function keptFields<T extends Item>(items: readonly T[], props: Props): T[] {
	return items.filter((item) => {
		const path = pathOf(item.at);
		return path !== null && locate(item, path, props) !== null;
	});
}

/** 링크는 요소 조정과 같은 단서로 찾되, 서로 다른 링크의 대상을 합치지 않는다. 강조할 글은 단서가 아니다. */
export class Annotations {
	declare private readonly nominal: void;
	constructor(readonly links: readonly Item[], readonly marks: readonly TextMark[]) {}

	keptIn(props: Props): Annotations {
		return new Annotations(keptFields(this.links, props), this.marks);
	}

	follow(before: Props, after: Props, list: ListShift | null, edits?: TextSteps): Annotations {
		const change = new PropsChange(before, after, list);
		const moved = followPlaces(this.links, change);
		const links = this.links.flatMap((item, index) => moved[index] === null ? [] : [moved[index] ?? item]);
		let shifted = [...this.marks];
		let split: TextMark[] = [];
		// 양쪽 자리는 이미 새 목록 기준이다. 다른 항목의 번호를 다 옮긴 뒤 합친다.
		if (list && edits?.tail && edits.steps.length === 1) {
			const path = pathOf(edits.at), tail = pathOf(edits.tail);
			const old = path && valueAt(before, path), first = path && valueAt(after, path), last = tail && valueAt(after, tail);
			if (typeof old === 'string' && typeof first === 'string' && typeof last === 'string') {
				const own = shifted.filter(mark => mark.at === edits.at);
				split = splitMarks(own, edits.at, edits.tail, old, first, last, edits.steps[0]);
				shifted = shifted.filter(mark => mark.at !== edits.at);
			}
		}
		for (const at of new Set(shifted.map((item) => item.at))) {
			const path = pathOf(at);
			const next = path && (list ? list.after(path) : path);
			if (!path || !next) continue;
			const old = valueAt(before, path), now = valueAt(after, next);
			if (typeof old === 'string' && old !== now) {
				shifted = movedMarks(shifted, at, old, typeof now === 'string' ? now : '', edits?.at === at ? edits.steps : undefined);
			}
		}
		const marks = !list ? shifted : shifted.flatMap((mark) => {
			const path = pathOf(mark.at);
			const next = path && list.after(path);
			return next ? [{ ...mark, at: pointerOf(next) }] : [];
		});
		return new Annotations(links, [...split, ...marks]);
	}
}

/** 요소마다 덧씌운 값. 적지 않은 구간은 빈 목록이다 */
export class Adjustments {
	declare private readonly nominal: void;
	private constructor(readonly items: readonly Item[]) {}

	static of(items: readonly Item[]): Adjustments {
		return new Adjustments(items);
	}

	/** 적은 차례와 상관없이 같은 값인지 */
	equals(other: Adjustments): boolean {
		const keys = (list: Adjustments): string => list.items.map((item) => JSON.stringify(item)).sort().join('\n');
		return keys(this) === keys(other);
	}

	/** 내용에 없는 칸이나 항목을 가리키는 값의 자리. 자식 차례는 그려 보아야 알 수 있어 있는 것으로 친다 */
	missingIn(props: Props): readonly Position[] {
		return Position.each(this.items)
			.filter(([item]) => {
				const path = pathOf(item.at);
				return path !== null && locate(item, path, props) === null;
			})
			.map(([, at]) => at);
	}

	/** 내용이 바뀐 뒤의 값. 어느 항목의 값인지 가릴 수 없으면 적힌 그대로 둔다 */
	follow(before: Props, after: Props, list: ListShift | null): Adjustments {
		const change = new PropsChange(before, after, list);
		const settled = followPlaces(this.items, change);
		const followed = new Map<string, Item>();
		const asWritten = new Set<string>();
		for (const [index, item] of this.items.entries()) {
			const next = settled[index];
			if (next === null) continue;
			const { at, text } = next ?? item;
			const key = JSON.stringify([at, text ?? null]);
			if (next === undefined) {
				// 가리지 못해 그대로 둔 값은 그 자리에 온 항목의 값에 섞지 않는다
				if (followed.has(key)) continue;
				followed.set(key, item);
				asWritten.add(key);
			} else {
				followed.set(key, asWritten.delete(key) ? next : { ...followed.get(key), ...next });
			}
		}
		return new Adjustments([...followed.values()]);
	}

	/** 장면을 바꾼 뒤에도 남는 값. 내용에 있는 칸의 값만이다. 새 장면에 없는 칸이 내용에 있으면 덱 검사가 거절한다 */
	keptIn(props: Props): Adjustments {
		return new Adjustments(keptFields(this.items, props));
	}

	/** 다른 구간의 요소 하나에서 온 값을 적거나 지운다. 다른 요소의 값은 남는다 */
	receive(spread: Spread, source: Props, target: Props): Adjustments {
		const place = spread.placeIn(source, target);
		return place === null ? this : this.write(place, spread.values, this.sameElement(spread, place, source, target));
	}

	/** 값을 가져온 구간과 이어진 구간은 같은 요소라 자리를 바꾸지 않고 적는다 */
	accept(spread: Spread, props: Props): Adjustments {
		const { place, values } = spread;
		const exact = this.items.filter((item) => item.at === place.at && item.text === place.text && !isLost(item));
		return this.write(place, values, exact.length > 0 ? exact : this.sameElement(spread, place, props, props));
	}

	/** 그 요소에 이미 적은 항목. source 는 값을 가져온 구간의 내용이고 props 는 이 목록이 딸린 구간의 내용이다 */
	private sameElement({ place: from, values }: Spread, place: Item, source: Props, props: Props): readonly Item[] {
		const path = pathOf(place.at);
		if (path !== null) {
			return this.items.filter((item) => {
				const other = pathOf(item.at);
				const here = other && locate(item, other, props);
				return here !== null && samePath(here, path);
			});
		}
		// 잃은 값은 이 요소의 값인지 알 수 없다
		const there = this.items.filter((item) => item.at === place.at && !isLost(item));
		const tagged = there.filter((item) => item.tag?.toLowerCase() === place.tag?.toLowerCase());
		// 글이 없는 항목은 한 차례에 하나만 적을 수 있다. 값을 적을 때는 태그가 달라도 그것을 바꾼다
		const open = (values === null ? tagged : there).filter((item) => item.text === undefined);
		if (open.length > 0) return open;
		// 멈춤점마다 다른 요소가 같은 차례에 놓이거나, 항목이 옮겨져 적힌 차례가 낡았을 수 있다. 다른 칸의 글이면 다른 요소이고,
		// 하나로 좁혀지지 않으면 이 요소의 값이라고 하지 않는다
		const spots = textSpots(source, from.text ?? '');
		const alike = tagged.filter((item) =>
			(item.of === undefined || from.of === undefined || item.of === from.of) && !apart(spots, textSpots(props, item.text ?? '')));
		return alike.length === 1 ? alike : [];
	}

	private write(place: Item, values: Spread['values'], old: readonly Item[]): Adjustments {
		const next = values === null ? [] : [{ ...values, ...place }];
		const [first] = old;
		// 새 값을 적으면 자리와 글이 같은 잃은 값을 대신한다. 그런 항목 둘은 덱이 받지 않는다
		const rest = this.items.filter((item) => values === null || !isLost(item) || item.at !== place.at || item.text !== place.text);
		if (!first) return new Adjustments([...rest, ...next]);
		return new Adjustments(rest.flatMap((item) => (item === first ? next : old.includes(item) ? [] : [item])));
	}
}
