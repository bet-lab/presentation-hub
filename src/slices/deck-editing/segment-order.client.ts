/**
 * 구간을 옮겨 놓을 틈. 슬라이드 목록과 전체 보기의 격자가 함께 쓴다. 틈은 덱의 차례로 센 0부터 구간 수까지의 번호이고, 옮기는 구간을 빼기 전에 센다.
 */
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { membershipAt } from './sections.client.ts';
import type { SceneMetaListJson } from './ports.ts';

type Row = { id: string; part?: string };
type Rows = readonly Row[];
/** 어느 구간의 바로 앞이나 뒤. 같은 틈이어도 줄의 끝과 다음 줄의 처음은 다른 자리에 선을 긋는다 */
export type Mark = { id: string; side: 'before' | 'after' };
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> & { id: string };

/** 옮기는 구간을 뺀 목록에서 그 틈의 차례. 이동 연산(move)의 index다 */
export const restIndex = (rows: Rows, ids: readonly string[], gap: number): number =>
	rows.slice(0, gap).filter(({ id }) => !ids.includes(id)).length;

/** 옮긴 뒤의 차례. 함께 옮기는 구간끼리는 덱의 차례를 지킨다 */
export function reordered<T extends Row>(rows: readonly T[], ids: readonly string[], gap: number): T[] {
	const moving = rows.filter(({ id }) => ids.includes(id));
	return rows.filter(({ id }) => !ids.includes(id)).toSpliced(restIndex(rows, ids, gap), 0, ...moving);
}

/** 옮겨도 차례가 그대로다 */
export const isSettled = (rows: Rows, ids: readonly string[], gap: number): boolean =>
	reordered(rows, ids, gap).every((row, index) => row === rows[index]);

/** 차례가 같더라도 구역 경계를 넘어 소속만 바꾸는 자리는 남긴다. */
export function unchangedDrop(deck: DeckJson, ids: readonly string[], gap: number, side: Mark['side']) {
	if (!isSettled(deck.segments, ids, gap)) return false;
	if (!deck.sections) return true;
	// 자기 머리줄 바로 아래에 놓으면 뺀 뒤의 이웃 대신 원래 소속을 가리킨다.
	const anchor = deck.segments[gap - (side === 'after' ? 1 : 0)];
	if (anchor && ids.includes(anchor.id)) return true;
	const index = restIndex(deck.segments, ids, gap);
	const target = membershipAt(deck, ids, index, side);
	return target.keep || target.section === deck.segments[index]?.section;
}

/** 그 자리의 틈. 덱에 없는 구간이면 null이다 */
export function markGap(rows: Rows, { id, side }: Mark): number | null {
	const index = rows.findIndex((row) => row.id === id);
	return index < 0 ? null : index + (side === 'after' ? 1 : 0);
}

/** 키보드로 멈추는 자리. 보이는 구간의 앞뒤 가운데 놓은 결과가 다른 것만 덱의 차례로 준다 */
export function gapStops(rows: Rows, shown: Rows, ids: readonly string[]): Mark[] {
	const stops = new Map<number, Mark>();
	for (const { id } of shown) for (const side of ['before', 'after'] as const) {
		const gap = markGap(rows, { id, side });
		const at = gap === null ? null : restIndex(rows, ids, gap);
		if (at !== null && !stops.has(at)) stops.set(at, { id, side });
	}
	return [...stops].sort(([a], [b]) => a - b).map(([, mark]) => mark);
}

/** 집은 채 방향키를 눌러 갈 자리의 번호. 좌우는 한 자리, 위아래는 격자의 한 줄이다. 받지 않는 키면 null이다 */
export function stepStop(
	{ deck, shown, ids, stops, columns }: { deck: Rows; shown: Rows; ids: readonly string[]; stops: readonly Mark[]; columns: number }, from: number, key: string
): number | null {
	const last = stops.length - 1;
	switch (key) {
		case 'ArrowLeft': return Math.max(0, from - 1);
		case 'ArrowRight': return Math.min(last, from + 1);
		case 'Home': return 0;
		case 'End': return last;
		case 'ArrowUp':
		case 'ArrowDown': {
			const mark = stops[from];
			const at = shown.findIndex(({ id }) => id === mark?.id) + (key === 'ArrowUp' ? -columns : columns);
			const row = shown[at];
			if (!mark || !row) return key === 'ArrowUp' ? 0 : last;
			const place = (stop: Mark) => restIndex(deck, ids, markGap(deck, stop) ?? 0);
			const wanted = place({ id: row.id, side: mark.side });
			return stops.findIndex((stop) => place(stop) === wanted);
		}
		default: return null;
	}
}

const outside = (from: number, to: number, at: number) => Math.max(from - at, 0, at - to);

/** 포인터에서 가장 가까운 칸의 앞이나 뒤. 줄을 먼저 고르고 그 줄에서 고르므로 줄 끝의 빈 자리는 그 줄의 마지막 칸 뒤다 */
export function nearestMark(boxes: readonly Box[], { x, y }: { x: number; y: number }): Mark | null {
	let near: { box: Box; down: number; across: number } | null = null;
	for (const box of boxes) {
		const [down, across] = [outside(box.top, box.bottom, y), outside(box.left, box.right, x)];
		if (!near || down < near.down || (down === near.down && across < near.across)) near = { box, down, across };
	}
	return near && { id: near.box.id, side: x < (near.box.left + near.box.right) / 2 ? 'before' : 'after' };
}

/** 그 틈이 어디인지 옮기기 전의 번호로 적는다. 바로 옆 구간이 검색에 가려져 보이지 않으면 그것도 알린다 */
export function placeText(rows: Rows, ids: readonly string[], gap: number, shown: Rows): string {
	const stays = ({ id }: Row) => !ids.includes(id);
	const before = rows.slice(0, gap).findLastIndex(stays);
	const next = rows.slice(gap).findIndex(stays);
	const after = next < 0 ? -1 : gap + next;
	const place = before < 0 ? '맨 앞' : after < 0 ? `${before + 1}번 다음 맨 뒤` : `${before + 1}번과 ${after + 1}번 사이`;
	const hidden = [before, after].filter((index) => index >= 0 && !shown.some(({ id }) => id === rows[index]?.id));
	return `${place}에 놓습니다.` + (hidden.length ? ` ${hidden.map((index) => index + 1 + '번').join('과 ')}은 검색에 가려져 있습니다.` : '');
}

type Links = Pick<DeckJson, 'segments' | 'canvas'>;
type Scenes = SceneMetaListJson['scenes'];

/**
 * 재생기가 그 구간을 이어서 여는 앞 구간의 id. 이어 가지 않으면 undefined다.
 * timeline의 pairTransition과 무대의 continueSource가 보는 조건과 같다. 사이에 다른 구간이 끼는 것은 상관없다
 */
function continuedFrom({ segments, canvas }: Links, index: number, scenes: Scenes): string | undefined {
	const segment = segments[index];
	if (segment?.part === undefined || segment.enter?.kind !== 'continue') return undefined;
	const source = segments.slice(0, index).findLast(({ part }) => part === segment.part);
	const height = ({ canvas: made }: SegmentJson) => made && made.fit !== 'redraw' ? made.h : canvas.h;
	return source && source.scene === segment.scene && source.seed === segment.seed && height(source) === height(segment) &&
		(source.beats.at(-1)?.at ?? source.range?.[0] ?? 0) === (segment.range?.[0] ?? 0) &&
		scenes.find(({ id }) => id === segment.scene)?.continuable !== false ? source.id : undefined;
}

const linksOf = (deck: Links, scenes: Scenes) =>
	new Map(deck.segments.map(({ id }, index) => [id, continuedFrom(deck, index, scenes)]));

/**
 * 이어진 것이 끊기는 이동. order는 덱의 차례, ids와 gap은 옮길 것과 그 틈이다. groups는 끊기는 묶음들이고, wide는 어느 묶음도 끊기지 않게
 * 함께 옮길 것과 그 틈이다. 같은 이동의 계획이 모두 같아야 물을 때 보인 것과 같은 일이다
 */
export type LinkedMovePlan = { order: string[]; ids: string[]; gap: number; groups: string[][]; wide: { ids: string[]; gap: number } | null };

/**
 * 옮기면 재생기가 이어 가던 앞 구간이 달라지는 묶음을 찾는다. 끊기지 않으면 null이다.
 * 함께 옮길 것을 더하면 갈 자리가 달라져 다른 묶음이 끊길 수 있으므로, 더 끊기는 것이 없을 때까지 넓힌다. 함께 옮기면 차례가 그대로이거나 갈 자리가 없으면 wide가 null이다
 */
export function linkedMove(deck: Links, scenes: Scenes, ids: readonly string[], gapOf: (ids: readonly string[]) => number | null): LinkedMovePlan | null {
	const { segments } = deck;
	const was = linksOf(deck, scenes);
	const chains: string[][] = [];
	for (const [id, from] of was) {
		const chain = from === undefined ? undefined : chains.find((item) => item.includes(from));
		if (chain) chain.push(id);
		else chains.push([id]);
	}
	const cut = (moving: readonly string[], gap: number) => {
		const now = linksOf({ ...deck, segments: reordered(segments, moving, gap) }, scenes);
		return chains.filter((chain) => chain.slice(1).some((id) => was.get(id) !== now.get(id)));
	};
	const start = gapOf(ids);
	const groups = start === null ? [] : cut(ids, start);
	if (start === null || !groups.length) return null;
	const plan = { order: segments.map(({ id }) => id), ids: [...ids], gap: start, groups };
	let [all, more] = [[...ids], groups.flat()];
	for (;;) {
		all = segments.flatMap(({ id }) => all.includes(id) || more.includes(id) ? [id] : []);
		const gap = gapOf(all);
		if (gap === null || isSettled(segments, all, gap)) return { ...plan, wide: null };
		more = cut(all, gap).flat().filter((id) => !all.includes(id));
		if (!more.length) return { ...plan, wide: { ids: all, gap } };
	}
}

/** 앞뒤 구역을 한 번에 넘긴다. 떨어져 있던 같은 구역도 전체 선택과 같은 순서로 모은다. */
export function sectionGap(deck: DeckJson, ids: readonly string[], step: -1 | 1) {
	const { segments } = deck;
	const moving = (row: SegmentJson) => ids.includes(row.id);
	let at = step < 0 ? segments.findIndex(moving) - 1 : segments.findLastIndex(moving) + 1;
	const neighbor = segments[at];
	if (!neighbor) return null;
	if (neighbor.section && deck.sections?.some(({ id }) => id === neighbor.section)) {
		while (segments[at + step]?.section === neighbor.section) at += step;
	}
	return step < 0 ? at : at + 1;
}

/** 목록과 전체 보기, 낭독에서 쓰는 놓을 자리와 소속. */
export function moveText(deck: DeckJson, ids: readonly string[], gap: number, shown: Rows, side?: Mark['side']) {
	const place = placeText(deck.segments, ids, gap, shown);
	const { text } = membershipAt(deck, ids, restIndex(deck.segments, ids, gap), side);
	return text ? place + ' ' + text : place;
}

/** 옮길 장을 뺀 차례에서 한 틈의 양쪽이 다른 구역이면 두 자리를 모두 준다. */
export function sectionStops(deck: DeckJson, shown: Rows, ids: readonly string[], folded: readonly string[] = []) {
	const moving = new Set(ids);
	const visible = new Set(shown.map(row => row.id));
	const names = new Set(deck.sections?.map(item => item.id));
	const group = (row?: SegmentJson) => row?.section && names.has(row.section) ? row.section : undefined;
	const rest = deck.segments.filter(row => !moving.has(row.id));
	const source = deck.segments.find(row => moving.has(row.id));
	const whole = ids.length > 1 && source?.section && !rest.some(row => row.section === source.section);
	const keep = whole || deck.segments.some(row => moving.has(row.id) && row.section !== source?.section);
	const stops: Mark[] = [];
	for (let i = 0; i <= rest.length; i++) {
		const left = rest[i - 1], right = rest[i];
		const a = group(left), b = group(right);
		const after = left && visible.has(left.id), before = right && visible.has(right.id);
		if (a && a === b && folded.includes(a)) continue;
		if (after && !(a && folded.includes(a) && before)) stops.push({ id: left.id, side: 'after' });
		if (before && (!after || (a && folded.includes(a)) || (!keep && a !== b && !(b && folded.includes(b))))) {
			stops.push({ id: right.id, side: 'before' });
		}
	}
	return stops;
}

/** 집어 든 자리에서는 자기 구역과 맞닿는 쪽을 고른다. 접힌 이웃은 한 번에 넘는다. */
export function sectionStanding(deck: DeckJson, shown: Rows, ids: readonly string[], mark: Mark | null, folded: readonly string[] = []) {
	const stops = sectionStops(deck, shown, ids, folded);
	const moving = new Set(ids);
	const positions = new Map<string, number>();
	const rows = deck.segments.filter(row => !moving.has(row.id));
	rows.forEach((row, index) => positions.set(row.id, index));
	const place = (item: Mark) => (positions.get(item.id) ?? 0) + (item.side === 'after' ? 1 : 0);
	const exact = mark && stops.findIndex(stop => stop.id === mark.id && stop.side === mark.side);
	if (exact !== null && exact >= 0) return { stops, from: exact };
	const at = deck.segments.findIndex(row => moving.has(row.id));
	const source = deck.segments[at]?.section;
	const right = stops.findIndex(stop => place(stop) >= at);
	if (right < 0) return { stops, from: stops.length };
	const here = stops[right];
	if (place(here) > at) return { stops, from: right - 0.5 };
	const next = stops[right + 1];
	const a = rows[at - 1]?.section, b = rows[at]?.section;
	if (ids.length === 1 && source && source !== a && source !== b && deck.sections?.some(item => item.id === source)) {
		return { stops, from: right + (here.side === 'before' ? -0.5 : 0.5) };
	}
	return { stops, from: next && place(next) === at && b === source ? right + 1 : right };
}

export function sectionStep(deck: DeckJson, shown: Rows, ids: readonly string[], step: number, mark: Mark | null, folded: readonly string[] = []) {
	const { stops, from } = sectionStanding(deck, shown, ids, mark, folded);
	return stops[step < 0 ? Math.ceil(from) - 1 : Math.floor(from) + 1] ?? null;
}
