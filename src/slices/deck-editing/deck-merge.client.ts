/**
 * 편집을 시작한 판, 내 덱, 바깥 판을 견주어 하나로 합친다. 두 쪽의 편집이 겹치지 않고 놓을 자리가 하나뿐일 때만 합치고,
 * 조금이라도 애매하면 null이다. 그때는 사람이 고른다.
 */
import { deckDifference, settingNames } from './deck-difference.wire.ts';
import { historyOf, inverseOf, stacksOf, type EditHistory, type HistoryStack, type InverseJson } from './edit.client.ts';
import { carriesChanges, textStep, type TextStep } from './emphasis.values.ts';
import { formats, moveMarks } from './emphasis.client.ts';
import { propAt, replace, stepsOf } from './inspector.client.ts';
import { canonical } from './edit.values.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';

type Rows = ReadonlyMap<string, SegmentJson>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b) || canonical(a) === canonical(b);

/** 처음 다른 구간에서 멈춘다. 되돌릴 칸마다 부르므로 덱 전체를 글로 쓰지 않는다. */
function sameDeck(a: DeckJson, b: DeckJson) {
	const { segments: left, ...one } = a, { segments: right, ...other } = b;
	return a === b || (left.length === right.length && same(one, other) && left.every((row, index) => same(row, right[index])));
}

const rowsOf = ({ segments }: DeckJson): Rows => new Map(segments.map((segment) => [segment.id, segment]));

/** 한쪽만 바꿨으면 그쪽 값이고, 둘이 다르게 바꿨으면 null이다. 없는 값은 undefined다 */
export function pick<T>(base: T, mine: T, theirs: T): { value: T } | null {
	if (same(mine, base)) return { value: theirs };
	return same(theirs, base) || same(mine, theirs) ? { value: mine } : null;
}

/** 이 이름이 같은 구간들은 함께 움직인다. 이어진 구간의 part와, 함께 쓰는 버전의 짝이다 */
const groupsOf = ({ part, takes = [] }: SegmentJson) =>
	[part === undefined ? [] : 'part ' + part, ...takes.map(({ pair }) => (pair === undefined ? [] : 'pair ' + pair))].flat();

/** 다른 구간과 앞뒤가 바뀐 구간. 둘을 맞바꾸면 둘 다 든다 */
function displaced(base: DeckJson, side: DeckJson) {
	const at = new Map(base.segments.map(({ id }, index) => [id, index]));
	const order = side.segments.flatMap(({ id }) => ({ id, was: at.get(id) ?? -1 })).filter(({ was }) => was >= 0);
	return order.filter(({ was }, now) => order.some((row, index) => (index < now ? row.was > was : row.was < was))).map(({ id }) => id);
}

/** 한쪽에서 한 일 가운데 다른 쪽도 똑같이 한 것을 뺀 것 */
function doneBy(base: DeckJson, side: DeckJson, other: DeckJson, moved: string[]) {
	const [was, now, there] = [base, side, other].map(rowsOf);
	const changed = [...new Set([...was.keys(), ...now.keys()])].filter((id) => !same(now.get(id), was.get(id)) && !same(now.get(id), there.get(id)));
	const setting = (key: 'canvas' | 'theme' | 'type') => !same(side[key], base[key]) && !same(side[key], other[key]);
	return {
		segments: new Set([...changed, ...moved]),
		canvas: setting('canvas'), theme: setting('theme'), type: setting('type')
	};
}

/** 세 판 어디서든 이어진 구간이나 버전의 짝은 함께 대조한다. */
function linkedGroups(decks: readonly DeckJson[]) {
	const groups = new Map<string, Set<string>>();
	for (const segment of decks.flatMap(({ segments }) => segments)) {
		for (const name of groupsOf(segment)) groups.set(name, (groups.get(name) ?? new Set()).add(segment.id));
	}
	return [...groups.values()];
}

/** 여러 짝을 가진 구간도 한 번만 고르게, 세 판에 걸쳐 맞닿은 묶음을 잇는다. */
export function connected(groups: Set<string>[]) {
	const byId = new Map<string, Set<string>>();
	for (const group of groups) {
		const joined = new Set(group);
		for (const id of group) for (const member of byId.get(id) ?? []) joined.add(member);
		for (const id of joined) byId.set(id, joined);
	}
	return byId;
}

/** 새로 더한 구간들과 그 앞뒤에 있던 구간. 덱의 처음과 끝은 null이다 */
type Run = { left: string | null; right: string | null; rows: string[] };
function runsOf(side: DeckJson, was: Rows): Run[] {
	const runs: Run[] = [];
	let run: Run = { left: null, right: null, rows: [] };
	for (const segment of side.segments) {
		if (!was.has(segment.id)) run.rows.push(segment.id);
		else {
			if (run.rows.length) runs.push({ ...run, right: segment.id });
			run = { left: segment.id, right: null, rows: [] };
		}
	}
	return run.rows.length ? [...runs, run] : runs;
}

/** 남은 구간들의 차례 사이에 더한 구간을 끼운다. 앞뒤에 있던 두 구간이 지금도 나란할 때만 자리가 분명하다 */
function weave(order: readonly string[], mine: readonly Run[], theirs: readonly Run[]) {
	const gaps = [null, ...order].map((left, index) => {
		const here = (runs: readonly Run[]) => runs.find((run) => run.left === left && run.right === (order[index] ?? null))?.rows;
		return { left, mine: here(mine), theirs: here(theirs) };
	});
	const placed = (side: 'mine' | 'theirs') => gaps.filter((gap) => gap[side]).length;
	if (placed('mine') < mine.length || placed('theirs') < theirs.length) return null;
	if (gaps.some((gap) => gap.mine && gap.theirs && !same(gap.mine, gap.theirs))) return null;
	const ids = gaps.flatMap((gap) => [gap.left ?? [], gap.mine ?? gap.theirs ?? []].flat());
	return new Set(ids).size === ids.length ? ids : null;
}

/**
 * 자동 저장과 사람이 고르는 합치기가 같은 자리·묶음 판정을 쓴다. 구간의 값과 별개로, 끼워 넣을 자리가 분명한 id의 차례를 준다.
 * 지운 쪽과 고친 쪽이 다투는 구간은 고친 쪽의 자리에 먼저 끼워 두고 삭제를 택하면 뺀다. 옮긴 것을 지웠다면 자리를 정하지 않는다.
 */
export function compareDecks(base: DeckJson, mine: DeckJson, theirs: DeckJson) {
	const [was, here, there] = [base, mine, theirs].map(rowsOf);
	const orderIn = ({ segments }: DeckJson) => segments.map(({ id }) => id).filter((id) => was.has(id) && here.has(id) && there.has(id));
	const left = orderIn(mine);
	const right = orderIn(theirs);
	const order = pick(orderIn(base), left, right);
	const movedHere = displaced(base, mine);
	const movedThere = displaced(base, theirs);
	const moved = same(left, right) ? [] : [...movedHere, ...movedThere];
	const gone = movedHere.some((id) => !there.has(id)) || movedThere.some((id) => !here.has(id));
	const local = doneBy(base, mine, theirs, moved.length ? movedHere : []);
	const outside = doneBy(base, theirs, mine, moved.length ? movedThere : []);
	const groups = linkedGroups([base, mine, theirs]);
	const canvas = (local.canvas && outside.segments.size > 0) || (outside.canvas && local.segments.size > 0);
	const fonts = (local.theme && outside.type) || (outside.theme && local.type);
	/** 양쪽이 한 묶음을 나눠 고치거나 같은 구간을 다르게 고쳤다. */
	const overlaps = (ids: Set<string>) => [local, outside].every(({ segments }) => [...ids].some((id) => segments.has(id)));
	/** 선택에 따라 남을 수도 있는 구간까지 포함한다. 같은 자리에 더한 구간의 값은 별도로 대조해야 한다. */
	function arrange(keep: ReadonlySet<string>) {
		if (gone || !order) return null;
		// 차례를 그대로 뒀으면 지울지 고르는 구간이 여럿 나란해도 원래 차례가 있다.
		if (!movedHere.length && !movedThere.length) {
			return weave([...was.keys()].filter((id) => keep.has(id)), runsOf(mine, was), runsOf(theirs, was));
		}
		const anchors = new Map(was);
		for (const id of keep) if (!here.has(id) || !there.has(id)) anchors.delete(id);
		return weave(order.value, runsOf(mine, anchors), runsOf(theirs, anchors));
	}
	return { was, here, there, groups, overlaps, canvas, fonts, moved: new Set(moved), gone, order, arrange };
}

type LocalSteps = (id: string, at: string, before: string) => TextStep[] | undefined;

/** 한쪽은 강조만, 다른 쪽은 그 칸의 문장 하나만 고친 경우다. 목록 이동이나 서로 다른 서식 편집은 사람이 고른다. */
function combineMarks(base: SegmentJson, styled: SegmentJson, edited: SegmentJson, local?: LocalSteps) {
	if (base.part || base.takes || same(base.marks, styled.marks) ||
		!same({ ...base, marks: styled.marks }, styled) || !same({ ...base, props: edited.props, marks: edited.marks }, edited)) return;
	for (const { at } of styled.marks ?? base.marks ?? []) {
		const path = stepsOf(at);
		if (!path) continue;
		const before = propAt(base.props, path), after = propAt(edited.props, path);
		if (typeof before !== 'string' || typeof after !== 'string' || before === after ||
			!same(replace(base.props, path, after), edited.props)) continue;
		const steps = local?.(base.id, at, before);
		const original = formats(base.marks ?? [], at, before);
		// 같은 서식을 한쪽에서 빼고 옆에 넣은 경우도 서로 다른 변경이다.
		const changes = formats(styled.marks ?? [], at, before).map((style, i) =>
			(style & ~original[i]) | ((original[i] & ~style) << 2));
		if (!carriesChanges(before, after, changes, steps)) return;
		if (!same(moveMarks(base.marks ?? [], at, before, after, steps), edited.marks ?? [])) return;
		// 같은 글이 이어지면 앞을 먼저 맞춘 경우와 뒤를 먼저 맞춘 경우가 다를 수 있다.
		const marks = moveMarks(styled.marks ?? [], at, before, after, steps);
		if (!steps) {
			const { start, end, insert } = textStep(before, after);
			let left = start;
			while (left > 0 && before[end - start + left - 1] === after[left + insert.length - 1]) left--;
			if (left < start) {
				const step = { start: left, end: end - start + left, insert: after.slice(left, left + insert.length) };
				if (changes.subarray(step.start, step.end).some(Boolean) ||
					!same(marks, moveMarks(styled.marks ?? [], at, before, after, [step]))) return;
			}
		}
		return { ...edited, marks: marks.length ? marks : undefined };
	}
}

/** 자동 합치기와 충돌 창 모두 같은 소속과 제외 상태에서 내용과 묶음을 비교한다. */
export function compareForMerge(base: DeckJson, mine: DeckJson, theirs: DeckJson, localSteps?: LocalSteps) {
	// 소속과 제외 여부는 모습과 독립이다. 세 판 모두에 남은 구간만 먼저 같은 값으로 맞춘다.
	const [before, local, outside] = [base, mine, theirs].map(rowsOf);
	const align = (deck: DeckJson) => ({ ...deck, segments: deck.segments.map((row) => {
		const a = before.get(row.id), b = local.get(row.id), c = outside.get(row.id);
		if (!a || !b || !c) return row;
		const section = pick(a.section, b.section, c.section);
		const skip = pick(a.skip, b.skip, c.skip);
		let merged = row;
		if (deck !== base && (a.marks || b.marks || c.marks)) {
			// 소속이나 제외 여부까지 바꾼 판에서도 글과 강조만 떼어 합친다.
			const [x, y] = [b, c].map((side) => ({ ...side, section: a.section, skip: a.skip }));
			merged = combineMarks(a, x, y) ?? combineMarks(a, y, x, localSteps) ?? row;
		}
		if (merged === row && (!section || section.value === row.section) && skip?.value === row.skip) return row;
		return { ...merged, section: section ? section.value : row.section, skip: skip?.value };
	}) });
	return compareDecks(align(base), align(mine), align(theirs));
}

/** 같은 구성의 편집이 겹칠 때만 양쪽 후보에 차이를 남긴다. */
export function mergeRuns(base: DeckJson, mine: DeckJson, theirs: DeckJson) {
	// 한쪽에서만 나눈 원본은 다른 쪽이 고친 순서에서도 두 조각이 한 자리다.
	const old = rowsOf(base);
	const splits = new Map<string, string[]>();
	for (const [side, other] of [[mine, theirs], [theirs, mine]]) {
		const opposite = rowsOf(other);
		for (const [index, row] of side.segments.entries()) {
			if (!old.has(row.id) || !row.part || !row.range || opposite.get(row.id)?.part !== old.get(row.id)?.part ||
				!same(opposite.get(row.id)?.range, old.get(row.id)?.range) || same(row.range, old.get(row.id)?.range)) continue;
			const tail: string[] = [];
			let end = row.range[1];
			for (let i = index + 1; i < side.segments.length; i++) {
				const part = side.segments[i];
				if (old.has(part.id) || part.part !== row.part || !part.range || part.range[0] !== end) break;
				tail.push(part.id);
				end = part.range[1];
			}
			if (tail.length) splits.set(row.id, tail);
		}
	}
	const align = (deck: DeckJson) => {
		if (!splits.size || !deck.runs) return deck;
		const own = rowsOf(deck);
		return { ...deck, runs: deck.runs.map(run => {
			const used = new Set(run.segments);
			const segments = run.segments.flatMap(id => [id, ...(splits.get(id) ?? []).filter(next => !own.has(next) && !used.has(next))]);
			return { ...run, segments };
		}) };
	};
	[base, mine, theirs] = [base, mine, theirs].map(align);
	const direct = pick(base.runs, mine.runs, theirs.runs);
	if (direct) return { mine: direct.value, theirs: direct.value };
	const [before, local, outside] = [base, mine, theirs].map(deck => new Map(deck.runs?.map(row => [row.id, row])));
	const ids = [...new Set([...before.keys(), ...local.keys(), ...outside.keys()])];
	const candidate = (side: typeof local) => {
		const runs = ids.flatMap(id => {
			const found = pick(before.get(id), local.get(id), outside.get(id));
			return (found ? found.value : side.get(id)) ?? [];
		});
		return runs.length ? runs : undefined;
	};
	return { mine: candidate(local), theirs: candidate(outside) };
}

/** 겹치지 않으면 합친 덱, 사람이 골라야 하면 null이다. 덱 검사는 부르는 쪽이 한다 */
export function mergeDecks(base: DeckJson, mine: DeckJson, theirs: DeckJson, localSteps?: LocalSteps): DeckJson | null {
	// 같은 판을 다시 합치면 구역의 차례와 빈 이름까지 그 판 그대로여야 한다.
	if (sameDeck(mine, base)) return theirs;
	if (sameDeck(theirs, base) || sameDeck(mine, theirs)) return mine;
	const keys = [...new Set([base, mine, theirs].flatMap((deck) => Object.keys(deck)))].filter((key) => key !== 'segments');
	const settings: [string, unknown][] = [];
	const runs = mergeRuns(base, mine, theirs);
	for (const key of keys) {
		if (key === 'sections') {
			const names = sectionNames(base, mine, theirs);
			if (!same(names.mine, names.theirs)) return null;
			settings.push([key, names.mine]);
			continue;
		}
		if (key === 'runs') {
			if (!same(runs.mine, runs.theirs)) return null;
			settings.push([key, runs.mine]);
			continue;
		}
		const found = pick<unknown>(Reflect.get(base, key), Reflect.get(mine, key), Reflect.get(theirs, key));
		if (!found) return null;
		settings.push([key, found.value]);
	}

	const { was, here, there, groups, overlaps, canvas, fonts, arrange } = compareForMerge(base, mine, theirs, localSteps);
	if (canvas || fonts || groups.some(overlaps)) return null;
	const contents = new Map<string, SegmentJson>();
	for (const id of new Set([...was.keys(), ...here.keys(), ...there.keys()])) {
		const found = pick(was.get(id), here.get(id), there.get(id));
		if (!found) return null;
		if (found.value) contents.set(id, found.value);
	}

	const ids = arrange(new Set(contents.keys()));
	const segments = ids?.map((id) => contents.get(id));
	if (!segments) return null;
	return joinedSections([base, mine, theirs], JSON.parse(JSON.stringify({ ...Object.fromEntries(settings), segments })));
}

// 이름은 구역별로 대조한다. 서로 다른 구역을 만들거나 고친 경우에는 둘 다 남긴다.
export function sectionNames(base: DeckJson, mine: DeckJson, theirs: DeckJson) {
	const direct = pick(base.sections, mine.sections, theirs.sections);
	if (direct) return { mine: direct.value, theirs: direct.value };
	const [before, left, right] = [base, mine, theirs].map(deck => new Map(deck.sections?.map(item => [item.id, item])));
	const order = pick([...before.keys()], [...left.keys()], [...right.keys()]);
	const ids = order?.value ?? [...new Set([...left.keys(), ...right.keys()])];
	const names = (side: typeof left) => {
		const result = ids.flatMap(id => {
			const name = pick(before.get(id), left.get(id), right.get(id));
			// 한쪽이 풀고 다른 쪽이 이름을 고쳤으면 남는 장이 있을 때만 새 이름이 필요하다.
			return (name ? name.value : side.get(id) ?? left.get(id) ?? right.get(id)) ?? [];
		});
		return result.length ? result : undefined;
	};
	return { mine: names(left), theirs: names(right) };
}

/** 한쪽에서 이미 떨어져 있던 구역은 복제나 이동으로 생긴 정상적인 소속이다. */
function separated(deck: DeckJson) {
	const seen = new Set<string>(), split = new Set<string>();
	for (const [i, { section }] of deck.segments.entries()) {
		if (!section || deck.segments[i - 1]?.section === section) continue;
		if (seen.has(section)) split.add(section);
		seen.add(section);
	}
	return split;
}

/** 합치면서 처음 끊긴 구역만 알린다. 원래 비어 있던 이름과 기존 목록의 차례는 그대로 둔다. */
export function joinedSections(decks: DeckJson[], joined: DeckJson, detached?: number[]) {
	const names = new Map(decks.flatMap(deck => deck.sections ?? []).map(item => [item.id, item]));
	if (!names.size) return joined;
	const fresh = separated(joined);
	for (const side of decks.slice(1)) for (const id of separated(side)) fresh.delete(id);
	const used = new Set<string>();
	for (const [index, row] of joined.segments.entries()) {
		const id = row.section;
		if (!id || !names.has(id)) continue;
		if (fresh.has(id) && used.has(id) && joined.segments[index - 1]?.section !== id) {
			if (!detached) return null;
			detached.push(index + 1);
			delete row.section;
		} else used.add(id);
	}
	const was = new Set(decks.flatMap(deck => deck.segments.map(row => row.section)));
	const sections = (joined.sections ?? []).filter(({ id }) => used.has(id) || !was.has(id));
	const listed = new Set(sections.map(item => item.id));
	// 이름이 사라진 슬라이드를 남겼으면 다음 구역 앞에 이름만 되살린다.
	const order = [...names.values()].filter(item => used.has(item.id));
	for (const [index, name] of order.entries()) {
		if (listed.has(name.id)) continue;
		const next = order.slice(index + 1).find(item => listed.has(item.id));
		const at = sections.findIndex(item => item.id === next?.id);
		sections.splice(at < 0 ? sections.length : at, 0, name);
	}
	if (sections.length) joined.sections = sections;
	else delete joined.sections;
	return joined;
}

/**
 * 답을 받지 못한 저장들이 바깥 판에 들어 있는지 가려 내 편집을 견줄 출발 판을 고른다. 들어 있으면 저장된 그 덱이고, 하나도 없으면 base다.
 * 저장된 것을 base와 견주면 내 편집이 바깥의 편집으로 보여, 되돌린 뒤에도 다시 살아난다. 일부만 보여 가릴 수 없으면 null이다.
 */
export function startingDeck(base: DeckJson, sent: readonly DeckJson[], theirs: DeckJson): DeckJson | null {
	const decks = [base, ...sent];
	/** from을 to로 바꾸는 편집이 바깥 판에 이미 다 들어 있다 */
	const holds = (from: DeckJson, to: DeckJson) => {
		const merged = mergeDecks(from, to, theirs);
		return merged !== null && same(merged, theirs);
	};
	return decks.find((deck) => decks.every((other) => other === deck || holds(other, deck))) ?? null;
}

/** 계산이 끝난 칸이 이전 이력과 합치기 전의 덱을 붙들지 않게 한다. */
function deferred(step: InverseJson, read: () => HistoryStack): HistoryStack {
	let pending: (() => HistoryStack) | null = read;
	let rest: HistoryStack = null;
	return {
		step,
		get rest() {
			if (pending) {
				rest = pending();
				pending = null;
			}
			return rest;
		}
	};
}

type Drop = (step: InverseJson, scope: 'one' | 'through') => void;

/**
 * 양쪽에서 당장 갈 수 있는 칸만 합친다. 같은 결과는 건너뛰고, 바깥 편집을 잃는 칸부터는 더 가지 않는다.
 * 다음 칸은 처음 되돌리거나 다시 할 때 한 번만 구한다. 합치기가 또 오면 앞서 받은 순서로 같은 검사를 거친다.
 */
export function rebaseHistory(
	history: EditHistory, deck: DeckJson, merge: (state: DeckJson) => DeckJson | null,
	keep?: (before: InverseJson, after: InverseJson) => void, dropPast?: Drop
): EditHistory {
	function rebase(stack: HistoryStack, expected: string, drop?: Drop): HistoryStack {
		for (let item = stack; item; item = item.rest) {
			const state: DeckJson = JSON.parse(JSON.stringify(item.step.deck));
			const next = merge(state);
			if (!next) {
				drop?.(item.step, 'through');
				return null;
			}
			const text = formatDeck(next);
			if (text === expected) {
				drop?.(item.step, 'one');
				continue;
			}
			const step = inverseOf(next, expected);
			keep?.(item.step, step);
			const source = item;
			return deferred(step, () => rebase(source.rest, text, drop));
		}
		return null;
	}
	const { past, future } = stacksOf(history);
	const expected = formatDeck(deck);
	return historyOf(deck, { past: rebase(past, expected, dropPast), future: rebase(future, expected) });
}

/** 합쳐도 보던 구간과 그 앞 구간, 구간의 차례, 덱의 모양이 그대로인가. 그대로면 무대와 집은 것을 건드리지 않는다 */
export function leavesView(mine: DeckJson, joined: DeckJson, segment: string | null) {
	const { added, removed, moved, changed, settings } = deckDifference(mine, joined);
	const at = joined.segments.findIndex(({ id }) => id === segment);
	return !added.length && !removed.length && !moved.length && settings.every((key) =>
		['title', 'language', 'sections', 'runs'].includes(key) || (!joined.pageFrame && (key === 'footer' || key === 'firstPage'))) &&
		(at < 0 || joined.segments.slice(Math.max(0, at - 1), at + 1).every(({ id }) => !changed.includes(id)));
}

const MANY = 3;

/** 내 덱에 새로 담긴 것을 알리는 한 문장. 구간은 합친 덱의 번호로, 빠진 구간은 이름으로 부른다. 새로 담긴 것이 없으면 null이다 */
export function joinedNotice(mine: DeckJson, joined: DeckJson, name: (id: string) => string) {
	const { added, removed, changed, moved, settings } = deckDifference(mine, joined);
	const number = (id: string) => joined.segments.findIndex((row) => row.id === id) + 1 + '번';
	const list = (ids: string[], call: (id: string) => string) => (ids.length > MANY ? `슬라이드 ${ids.length}장` : ids.map(call).join(', '));
	const parts = [
		changed.length && list(changed, number) + ' 고침', added.length && list(added, number) + ' 더함',
		removed.length && list(removed, name) + ' 뺌', moved.length && list(moved, number) + ' 옮김',
		settings.length && settingNames(settings, ', ') + ' 바뀜'
	].filter((part) => typeof part === 'string');
	if (!parts.length) return null;
	const only = parts.length > 1 ? null : changed.length ? { word: '고친', ids: changed } : added.length ? { word: '더한', ids: added } : null;
	if (!only) return '다른 곳에서 바뀐 것을 함께 담았습니다. ' + parts.join(' · ');
	return `다른 곳에서 ${only.word} ${list(only.ids, number)}${only.ids.length > MANY ? '을' : ' 슬라이드를'} 함께 담았습니다.`;
}
