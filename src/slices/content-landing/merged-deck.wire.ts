/**
 * 줄로 합친 덱에 두 쪽이 고친 것이 제자리에 들어갔는지 본다. Git은 줄의 자리만 맞추므로, 두 쪽이 한 구간에서 서로 다른 버전을 쓰거나 구간의
 * 차례를 바꾸면 고친 것이 충돌 없이 다른 버전이나 옆 구간에 붙는다. 쓰는 버전의 모습은 늘 구간 자신의 칸에 있기 때문이다.
 * 어긋난 구간을 찾으면, 그 구간을 통째로 견줘 다시 합칠 글을 만든다.
 */
import * as v from 'valibot';
import { canonical, same } from './json.values.ts';

const take = v.looseObject({ id: v.string(), use: v.optional(v.boolean()) });
const segment = v.looseObject({ id: v.string(), take: v.optional(v.string()), takes: v.optional(v.array(take)) });
const deck = v.looseObject({ segments: v.array(segment) });
type Segment = v.InferInput<typeof segment>;
type Deck = v.InferInput<typeof deck>;
type Cells = Readonly<Record<string, unknown>>;

/** 공통 조상과 합칠 두 쪽이다. */
export type Sides<T> = { base: T; ours: T; theirs: T };
type Side = 'ours' | 'theirs';

/**
 * segments는 어긋난 구간이고, 비어 있으면 덱 설정이 어긋났거나 구간으로 나눠 볼 수 없는 것이다. unread는 합칠 쪽과 합친 덱을 모두 읽을 수 없다는
 * 뜻이다. 그때는 합친 덱의 검사가 까닭을 알릴 수 있다.
 */
export type StrayDeck = { segments: string[]; unread: boolean };

/** 원문의 열쇠 차례를 지키려고 읽은 값을 그대로 쓴다. 덱의 꼴이 아니면 null이다. */
function open(text: string): Deck | null {
	try {
		const value: unknown = JSON.parse(text);
		return v.is(deck, value) ? value : null;
	} catch {
		return null;
	}
}

/** 읽을 수 없는 쪽이 있으면 null이다. */
function openSides(texts: Sides<string>): Sides<Deck> | null {
	const [base, ours, theirs] = [texts.base, texts.ours, texts.theirs].map(open);
	return base && ours && theirs && { base, ours, theirs };
}

const isCells = (value: unknown): value is Cells => value !== null && typeof value === 'object' && !Array.isArray(value);
const without = (cells: Cells, ...keys: string[]): Cells => Object.fromEntries(Object.entries(cells).filter(([key]) => !keys.includes(key)));
const keysOf = (...rows: Cells[]) => [...new Set(rows.flatMap((row) => Object.keys(row)))];
const find = (deck: Deck, id: string) => deck.segments.find((row) => row.id === id);

/** 두 쪽이 서로 다르게 고쳤다. */
const apart = ({ base, ours, theirs }: Sides<unknown>) => !same(ours, theirs) && !same(ours, base) && !same(theirs, base);

/**
 * 한쪽만 고친 값은 그쪽의 것이, 둘 다 고친 값은 안의 칸마다 그래야 한다. 아니면 참이다.
 * side는 충돌 표시를 모두 그쪽으로 푼 글을 본다는 뜻이고, 그때는 그쪽의 값 그대로인 것도 맞다.
 */
function strayed(sides: Sides<unknown>, merged: unknown, side?: Side): boolean {
	const { base, ours, theirs } = sides;
	if (side && same(merged, sides[side])) return false;
	if (!apart(sides)) return !same(merged, same(ours, base) ? theirs : ours);
	const lists = [base ?? [], ours, theirs, merged];
	if (lists.every((value) => Array.isArray(value))) return strayedList(lists, side);
	const rows = [base ?? {}, ours, theirs, merged];
	if (!rows.every(isCells)) return true;
	const [from, own, other, found] = rows;
	return keysOf(...rows).some((key) => strayed({ base: from[key], ours: own[key], theirs: other[key] }, found[key], side));
}

/** 두 항목에서 다른 칸의 수다. 칸으로 나눌 수 없는 값은 같거나 전혀 다르다. */
function gap(...items: [unknown, unknown]): number {
	const [one, other] = items.map((item): unknown => Array.isArray(item) ? Object.fromEntries(item.map((value: unknown, i) => [i, value])) : item);
	if (!isCells(one) || !isCells(other)) return same(one, other) ? 0 : Infinity;
	return keysOf(one, other).filter((key) => !same(one[key], other[key])).length;
}

/** 한쪽이 목록 안에서 항목을 옮겼는지. 제자리에 있던 항목보다, 제 자리를 떠난 다른 항목을 더 닮은 것이 있으면 옮긴 것이다. */
const shuffled = (base: unknown[], side: unknown[]) => side.some((item, i) => !same(item, base[i]) &&
	base.some((from, j) => !same(side[j], from) && gap(item, from) < gap(item, base[i])));

/**
 * 길이가 모두 같고 두 쪽 모두 항목을 옮기지 않았으면 자리마다 본다. 옮긴 목록을 자리로 견주면 옆 항목에 붙은 수정이 그 자리의 글을 고친 것처럼
 * 보인다. 자리로 맞지 않으면, 값마다 몇 번 나오는지가 두 쪽이 더하고 뺀 것과 맞는지 본다.
 */
function strayedList([base, ours, theirs, merged]: unknown[][], side?: Side): boolean {
	if ([ours, theirs, merged].every(({ length }) => length === base.length) && ![ours, theirs].some((list) => shuffled(base, list)) &&
		base.every((from, i) => !strayed({ base: from, ours: ours[i], theirs: theirs[i] }, merged[i], side))) return false;
	const counts = [base, ours, theirs, merged].map((list) => {
		const count = new Map<string, number>();
		for (const value of list) count.set(canonical(value), (count.get(canonical(value)) ?? 0) + 1);
		return count;
	});
	return [...new Set(counts.flatMap((count) => [...count.keys()]))].some((key) => {
		const [from, own, other, found] = counts.map((count) => count.get(key) ?? 0);
		return strayed({ base: from, ours: own, theirs: other }, found, side);
	});
}

/** 버전마다의 칸이다. 쓰는 버전의 모습은 구간에서 가져온다. 버전 목록이 없는 구간은 버전 하나이고, take에 적은 id나 구간의 id를 갖는다. */
function versionsOf(row: Segment): Map<string, Cells> {
	const look = without(row, 'id', 'part', 'section', 'skip', 'take', 'takes');
	return new Map(row.takes?.map((take): [string, Cells] => [take.id, take.use ? { ...take, ...look } : take]) ??
		[[row.take ?? row.id, { use: true, ...look }]]);
}

const tangled = ({ take, takes }: Segment) => !!takes &&
	(take !== undefined || new Set(takes.map(({ id }) => id)).size !== takes.length || takes.filter(({ use }) => use).length !== 1);

/** 두 쪽이 모두 고친 구간에서 버전마다 고친 것이 그 버전에 들어갔는지 본다. */
function strayedVersions(sides: Sides<Segment>, merged: Segment, side?: Side): boolean {
	const { base, ours, theirs } = sides;
	if (side && same(merged, sides[side])) return false;
	if ([ours, theirs, merged].some(tangled)) return true;
	for (const key of ['part', 'section', 'skip']) {
		if (strayed({ base: base[key], ours: ours[key], theirs: theirs[key] }, merged[key], side)) return true;
	}
	const [from, own, other, found] = [base, ours, theirs, merged].map(versionsOf);
	return [...new Set([from, own, other, found].flatMap((versions) => [...versions.keys()]))].some((id) =>
		strayed({ base: from.get(id), ours: own.get(id), theirs: other.get(id) }, found.get(id), side));
}

/**
 * 한쪽에 같은 id의 구간이 둘이면 원본과 그것을 베낀 것이다. 조상과 다른 것이 새로 넣거나 고친 것이므로 그 가운데 하나가 남아야 한다.
 * 다른 것이 없으면 베끼지 않은 쪽을 따른다.
 */
function strayedCopies({ base, ours, theirs }: Sides<Segment[]>, merged: Segment | undefined): boolean {
	const changed = [...ours, ...theirs].filter((row) => !same(row, base[0]));
	return !(changed.length ? changed : [(ours.length > 1 ? theirs : ours)[0]]).some((row) => same(row, merged));
}

/** 어긋난 구간의 id다. 덱 설정이 어긋났으면 null이 든다. */
function strayedIn(sides: Sides<Deck>, merged: Deck, side?: Side): (string | null)[] {
	const { base, ours, theirs } = sides;
	const [from, own, other, found] = [base, ours, theirs, merged].map((deck) => without(deck, 'segments'));
	const ids = new Set([base, ours, theirs, merged].flatMap(({ segments }) => segments.map(({ id }) => id)));
	return [...(strayed({ base: from, ours: own, theirs: other }, found, side) ? [null] : []), ...[...ids].filter((id) => {
		const [first, second, third, made] = [base, ours, theirs, merged].map(({ segments }) => segments.filter((row) => row.id === id));
		if (made.length > 1) return true;
		if ([first, second, third].some(({ length }) => length > 1)) return strayedCopies({ base: first, ours: second, theirs: third }, made[0]);
		const [before, mine, live, row] = [first[0], second[0], third[0], made[0]];
		return before && mine && live && row && apart({ base: before, ours: mine, theirs: live })
			? strayedVersions({ base: before, ours: mine, theirs: live }, row, side) : strayed({ base: before, ours: mine, theirs: live }, row, side);
	})];
}

/** Git이 남긴 충돌 표시 하나다. 표시는 줄의 처음에서 시작하고 JSON의 값은 그럴 수 없다. */
const MARKED = /^<{7}(?: .*)?\n([^]*?)^={7}\n([^]*?)^>{7}(?: .*)?(?:\n|$)/gm;

/** 표시를 한쪽으로 풀면 줄 끝의 쉼표만 맞지 않을 수 있다. 덱 파일은 값마다 한 줄이므로 다음 줄을 보고 고친다. */
function punctuated(text: string): string {
	const lines = text.split('\n').filter((line) => line.trim());
	return lines.map((line, i) => {
		const bare = line.trimEnd().replace(/,$/, '');
		return i + 1 === lines.length || /^\s*[\]}]/.test(lines[i + 1]) || /[[{]$/.test(bare) ? bare : bare + ',';
	}).join('\n');
}

/**
 * 합친 글이 맞으면 null이다. 충돌 표시가 있으면 표시를 한쪽으로 모두 푼 두 덱을 본다. 표시 밖에서 어긋난 것은 사람에게 보이지 않고,
 * 한쪽을 골랐을 때 구간이 둘이 되는 표시는 고를 수 없기 때문이다. 어느 쪽으로 풀어도 읽을 수 없으면 둘 다 고친 구간을 모두 짚는다.
 * sure면 그런 짐작을 답하지 않는다.
 */
export function strayDeck(texts: Sides<string>, merged: string, sure = false): StrayDeck | null {
	const sides = openSides(texts);
	if (!sides) return { segments: [], unread: !open(merged) };
	const solved = (['ours', 'theirs'] as const).map((side) => ({
		side, text: merged.replace(MARKED, (_, ours: string, theirs: string) => side === 'ours' ? ours : theirs)
	}));
	const views = solved.every(({ text }) => text === merged) ? [{ side: undefined, deck: open(merged) }]
		: solved.map(({ side, text }) => ({ side, deck: open(text) ?? open(punctuated(text)) }));
	const read = views.flatMap(({ side, deck }) => deck ? [strayedIn(sides, deck, side)] : []);
	if (sure && !read.length) return null;
	const found = new Set(read.length ? read.flat() : sides.base.segments.flatMap(({ id }) =>
		apart({ base: find(sides.base, id), ours: find(sides.ours, id), theirs: find(sides.theirs, id) }) ? id : []));
	return found.size || !read.length ? { segments: [...found].filter((id) => id !== null), unread: false } : null;
}

/** 구간을 한 줄로 줄인 세 글이다. whole은 합친 글에서 그 줄을 구간 전체로 되돌린다. */
export type LinedDeck = { texts: Sides<string>; whole(merged: string): string };

/** 한쪽만 차례를 바꿨으면 그쪽을 따르고, 다른 쪽에만 있는 구간은 거기서 바로 앞이던 구간 뒤에 놓는다. 서로 다르게 바꿨으면 null이다. */
function commonOrder({ base, ours, theirs }: Sides<Deck>): string[] | null {
	const [before, own, other] = [base, ours, theirs].map(({ segments }) => segments.map(({ id }) => id));
	const kept = before.filter((id) => own.includes(id) && other.includes(id));
	const placed = { base: kept, ours: own.filter((id) => kept.includes(id)), theirs: other.filter((id) => kept.includes(id)) };
	if (apart(placed)) return null;
	const [lead, rest] = same(placed.ours, kept) ? [other, own] : [own, other];
	const order = [...lead];
	for (const side of [rest, before]) {
		for (const [i, id] of side.entries()) if (!order.includes(id)) order.splice(i ? order.indexOf(side[i - 1]) + 1 : 0, 0, id);
	}
	return order;
}

const copied = ({ segments }: Deck) => new Set(segments.map(({ id }) => id)).size !== segments.length;

/** 구간은 덱 파일에서 네 칸 들어간 자리에 놓인다. */
const indented = (value: unknown) => '    ' + JSON.stringify(value, null, 2).replaceAll('\n', '\n    ');

/** 구간마다 뒤에 두는, 세 쪽이 같은 줄이다. Git은 양쪽이 이웃한 줄을 하나씩 고치거나 두 충돌 사이가 세 줄 이하이면 한 표시로 묶는다. */
const fence = (id: string) => [1, 2, 3, 4].map((n) => 'fence ' + n + ' ' + id);

const closed = (lines: string[]) => [...lines.slice(0, -1), ...lines.slice(-1).map((line) => line.replace(/,$/, ''))];

/**
 * 목록의 마지막 값 뒤에는 쉼표가 없다. 그 값이 충돌 표시 안에 있으면 양쪽 것에서 모두 뗀다. 한쪽이 지운 값이면 그쪽에서는 표시 앞의 값이
 * 마지막이므로, 그 값의 끝줄을 양쪽에 함께 넣는다.
 */
function closeList(lines: string[]): string[] {
	const last = lines.length - 1;
	if (!lines[last]?.startsWith('>>>>>>>')) return closed(lines);
	const [start, middle] = [lines.findLastIndex((line) => line.startsWith('<<<<<<<')), lines.lastIndexOf('=======')];
	const sides = [lines.slice(start + 1, middle), lines.slice(middle + 1, last)];
	const end = sides.every(({ length }) => length) || lines[start - 1].startsWith('>>>>>>>') ? [] : [lines[start - 1]];
	const [ours, theirs] = sides.map((side) => closed([...end, ...side]));
	return [...lines.slice(0, start - end.length), lines[start], ...ours, lines[middle], ...theirs, lines[last]];
}

/**
 * 세 쪽의 구간을 같은 차례로 놓고 구간마다 한 줄로 줄인다. 내용이 같은 쪽은 줄도 같으므로, 한쪽만 고친 구간은 옮겨졌어도 그대로 합쳐지고
 * 둘 다 고친 구간은 통째로 충돌한다. 둘 다 고쳤어도 ids에 없는 구간은 글 그대로 두어 줄마다 합친다. 구간 사이에 같은 줄을 두어 구간마다
 * 따로 합쳐지게 한다. 덱으로 읽을 수 없거나, 같은 id의 구간이 둘이거나, 차례를 정할 수 없으면 null이다.
 */
export function segmentLines(texts: Sides<string>, ids: ReadonlySet<string>): LinedDeck | null {
	const sides = openSides(texts);
	if (!sides || [sides.base, sides.ours, sides.theirs].some(copied)) return null;
	const order = commonOrder(sides);
	if (!order) return null;
	const blocks = new Map<string, string>();
	const fences = new Set(order.flatMap(fence).map(indented));
	const spelled = new Set(order.filter((id) => {
		const [base, ours, theirs] = [sides.base, sides.ours, sides.theirs].map((deck) => find(deck, id));
		return !ids.has(id) && base && ours && theirs && apart({ base, ours, theirs });
	}));
	const lined = (deck: Deck) => JSON.stringify({
		...deck, segments: order.flatMap((id) => {
			const row = find(deck, id);
			if (!row || spelled.has(id)) return [...(row ? [row] : []), ...fence(id)];
			const side = (['base', 'ours', 'theirs'] as const).find((side) => same(find(sides[side], id), row));
			const line = side + ' ' + id;
			blocks.set(indented(line), indented(row));
			return [line, ...fence(id)];
		})
	}, null, 2) + '\n';
	return {
		texts: { base: lined(sides.base), ours: lined(sides.ours), theirs: lined(sides.theirs) },
		whole(merged) {
			let lines: string[] = [];
			for (const line of merged.split('\n')) {
				const bare = line.endsWith(',') ? line.slice(0, -1) : line;
				if (!fences.has(bare)) lines.push(...((blocks.get(bare) ?? bare) + line.slice(bare.length)).split('\n'));
				else if (bare === line) lines = closeList(lines);
			}
			return lines.join('\n');
		}
	};
}

/** 세 판의 덱 설정과 구간 순서가 같을 때만 장별 선택을 제공한다. 연결이나 짝을 가르는 선택은 만들지 않는다. */
export function slideResolution(texts: Sides<string>) {
	const sides = openSides(texts);
	if (!sides) return null;
	const { base, ours, theirs } = sides;
	const outline = (deck: Deck) => ({ ...deck, segments: deck.segments.map(({ id }) => id) });
	if (!same(outline(base), outline(ours)) || !same(outline(base), outline(theirs))) return null;
	if (new Set(base.segments.map(({ id }) => id)).size !== base.segments.length) return null;
	if ([base, ours, theirs].some((deck) => deck.segments.some((row) => row.part || row.takes?.some((take) => take.pair)))) return null;
	const both: number[] = [], experiment: number[] = [], live: number[] = [];
	const segments = base.segments.map((row, index) => {
		const a = ours.segments[index], b = theirs.segments[index];
		if (same(a, b)) return a;
		if (same(row, a)) {
			live.push(index + 1);
			return b;
		}
		if (same(row, b)) experiment.push(index + 1);
		else both.push(index + 1);
		return a;
	});
	if (!both.length && !live.length && !experiment.length) return null;
	return {
		summary: { both, experiment, live },
		combine(choices: readonly Side[]) {
			if (choices.length !== both.length) return null;
			const picked = [...segments];
			for (const [index, number] of both.entries()) {
				const side = choices[index];
				if (side !== 'ours' && side !== 'theirs') return null;
				picked[number - 1] = sides[side].segments[number - 1];
			}
			return JSON.stringify({ ...ours, segments: picked }, null, 2) + '\n';
		}
	};
}
