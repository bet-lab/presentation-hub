/**
 * 편집을 시작한 판, 내 덱, 바깥 판을 견주어 하나로 합친다. 두 쪽의 편집이 겹치지 않고 놓을 자리가 하나뿐일 때만 합치고,
 * 조금이라도 애매하면 null이다. 그때는 사람이 고른다.
 */
import { deckDifference, settingNames } from './deck-difference.wire.ts';
import type { EditHistory, InverseJson } from './edit.client.ts';
import { canonical } from './edit.values.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';

type Rows = ReadonlyMap<string, SegmentJson>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b) || canonical(a) === canonical(b);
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

/** 겹치지 않으면 합친 덱, 사람이 골라야 하면 null이다. 덱 검사는 부르는 쪽이 한다 */
export function mergeDecks(base: DeckJson, mine: DeckJson, theirs: DeckJson): DeckJson | null {
	const keys = [...new Set([base, mine, theirs].flatMap((deck) => Object.keys(deck)))].filter((key) => key !== 'segments');
	const settings: [string, unknown][] = [];
	for (const key of keys) {
		const found = pick<unknown>(Reflect.get(base, key), Reflect.get(mine, key), Reflect.get(theirs, key));
		if (!found) return null;
		settings.push([key, found.value]);
	}

	const { was, here, there, groups, overlaps, canvas, fonts, arrange } = compareDecks(base, mine, theirs);
	if (canvas || fonts || groups.some(overlaps)) return null;
	const contents = new Map<string, SegmentJson>();
	for (const id of new Set([...was.keys(), ...here.keys(), ...there.keys()])) {
		const found = pick(was.get(id), here.get(id), there.get(id));
		if (!found) return null;
		if (found.value) contents.set(id, found.value);
	}

	const ids = arrange(new Set(contents.keys()));
	const segments = ids?.map((id) => contents.get(id));
	return segments ? JSON.parse(JSON.stringify({ ...Object.fromEntries(settings), segments })) : null;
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

/**
 * 이력의 덱마다 바깥의 편집을 얹는다. 얹을 수 없는 칸까지 되돌리면 바깥의 편집이 사라지므로 그 칸과 그 너머를 버린다.
 * 바깥도 똑같이 고쳐 아무것도 바꾸지 않게 된 칸은 뺀다. 남긴 칸의 번호를 함께 준다.
 */
export function rebaseHistory(history: EditHistory, deck: DeckJson, merge: (state: DeckJson) => DeckJson | null) {
	function rebase(steps: readonly InverseJson[]) {
		const kept: { step: InverseJson; index: number }[] = [];
		let expected = formatDeck(deck);
		for (let index = steps.length - 1; index >= 0; index--) {
			const state: DeckJson = JSON.parse(JSON.stringify(steps[index].deck));
			const next = merge(state);
			if (!next) break;
			const text = formatDeck(next);
			if (text === expected) continue;
			kept.unshift({ step: { kind: 'restore', deck: next, expected }, index });
			expected = text;
		}
		return kept;
	}
	const past = rebase(history.past);
	const future = rebase(history.future);
	return {
		history: { deck, past: past.map(({ step }) => step), future: future.map(({ step }) => step) },
		past: past.map(({ index }) => index), future: future.map(({ index }) => index)
	};
}

/** 합쳐도 보던 구간과 그 앞 구간, 구간의 차례, 덱의 모양이 그대로인가. 그대로면 무대와 집은 것을 건드리지 않는다 */
export function leavesView(mine: DeckJson, joined: DeckJson, segment: string | null) {
	const { added, removed, moved, changed, settings } = deckDifference(mine, joined);
	const at = joined.segments.findIndex(({ id }) => id === segment);
	return !added.length && !removed.length && !moved.length && settings.every((key) =>
		['title', 'language', 'sections', 'runs', 'footer', 'firstPage'].includes(key)) &&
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
