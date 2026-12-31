/**
 * 상자를 끄는 동안 이웃의 끝과 가운데, 같은 간격에 맞추고 그 자리를 알리는 안내선을 낸다. 돌린 상자는 보이는 외곽으로 셈한다. 이웃은 끌기를 시작할 때
 * neighborsOf로 한 번만 셈하고, 움직일 때마다 그 표만 읽는다. 길이는 모두 장면의 px다.
 */
import { moveBoxes, outline, spanOf, tidy, type Axis, type Box, type Point, type Span } from './free-layout.client.ts';
import type { Guide, Rect } from './free-layout.wire.ts';

/** 축에 수직인 선 하나. span은 그 선을 만든 상자가 선을 따라 차지하는 범위다. 끝은 끝끼리, 가운데는 가운데끼리 맞춘다 */
type Line = { at: number; middle: boolean; span: Span };
/** 축을 따라 나란한 상자 하나. cross는 다른 축에서 차지하는 범위다 */
type Block = Span & { cross: Span };
type Row = { lines: Line[]; blocks: Block[]; /** 이웃끼리 바로 붙어 선 빈 간격 */ gaps: Block[] };
export type Neighbors = Record<Axis, Row>;
/** 격자를 쓸지와 이웃, 이웃에 끌려가는 거리(장면의 px) */
export type Snapping = { grid: boolean; near: Neighbors; reach: number };

const axes = ['x', 'y'] as const;
const other = (axis: Axis): Axis => axis === 'x' ? 'y' : 'x';
const mid = ({ low, high }: Span) => (low + high) / 2;
const meets = (a: Span, b: Span) => a.low < b.high && b.low < a.high;
const shared = (a: Span, b: Span): Span => ({ low: Math.max(a.low, b.low), high: Math.min(a.high, b.high) });
/** 저장하는 자리의 반올림보다 크고 눈에 보이는 차이보다 작다 */
const SAME = 0.01;
const same = (a: number, b: number) => Math.abs(a - b) < SAME;

export function neighborsOf(boxes: readonly Box[], canvas: { w: number; h: number }): Neighbors {
	const outlines = boxes.map(outline);
	const row = (axis: Axis): Row => {
		const blocks = outlines.map((seen): Block => ({ ...seen[axis], cross: seen[other(axis)] }));
		const lines = blocks.flatMap(({ low, high, cross }): Line[] => [
			{ at: low, middle: false, span: cross }, { at: mid({ low, high }), middle: true, span: cross }, { at: high, middle: false, span: cross }
		]);
		const [length, breadth] = axis === 'x' ? [canvas.w, canvas.h] : [canvas.h, canvas.w];
		lines.push({ at: length / 2, middle: true, span: { low: 0, high: breadth } });
		const gaps = blocks.flatMap((a) => blocks.flatMap((b): Block[] => {
			if (b.low - a.high < SAME || !meets(a.cross, b.cross)) return [];
			const cross = shared(a.cross, b.cross);
			const filled = blocks.some((c) => c !== a && c !== b && meets(c.cross, cross) && c.low < b.low && c.high > a.high);
			return filled ? [] : [{ low: a.high, high: b.low, cross }];
		}));
		return { lines, blocks, gaps };
	};
	return { x: row('x'), y: row('y') };
}

/** 그 자리의 앞뒤에서 나란히 선 가장 가까운 이웃 */
function around({ blocks }: Row, own: Block) {
	let before: Block | null = null, after: Block | null = null;
	for (const block of blocks) {
		if (!meets(block.cross, own.cross)) continue;
		if (mid(block) < mid(own)) before = !before || block.high > before.high ? block : before;
		else after = !after || block.low < after.low ? block : after;
	}
	return { before, after };
}

/** 무엇에 맞출지. 앞의 것이 놓인 자리에서 맞지 않으면 다음 것으로 물러난다 */
const levels = ['all', 'lines', 'none'] as const;

/** 가장 가까운 맞춤까지 옮길 거리. 닿는 것이 없으면 null이다 */
function pull(row: Row, own: Block, reach: number, level: typeof levels[number]): number | null {
	if (level === 'none') return null;
	let best: number | null = null;
	const offer = (by: number) => { if (tidy(Math.abs(by)) <= reach && (best === null || Math.abs(by) < Math.abs(best))) best = by; };
	for (const { at, middle } of row.lines) {
		if (middle) offer(at - mid(own));
		else {
			offer(at - own.low);
			offer(at - own.high);
		}
	}
	if (level === 'lines') return best;
	const { before, after } = around(row, own);
	if (before && after && after.low - before.high >= own.high - own.low) offer((before.high + after.low) / 2 - mid(own));
	for (const { low, high, cross } of row.gaps) {
		if (!meets(cross, own.cross)) continue;
		if (before) offer(before.high + high - low - own.low);
		if (after) offer(after.low - (high - low) - own.high);
	}
	return best;
}

/** 지금 자리에서 실제로 맞은 것만 안내한다 */
export function guidesAt(near: Neighbors, seen: Record<Axis, Span>): Guide[] {
	return axes.flatMap((axis) => {
		const row = near[axis];
		const own: Block = { ...seen[axis], cross: seen[other(axis)] };
		const found = new Map<number, Guide>();
		for (const { at, middle, span } of row.lines) {
			if (!(middle ? [mid(own)] : [own.low, own.high]).some((edge) => same(edge, at))) continue;
			const key = Math.round(at / SAME);
			const line = found.get(key);
			found.set(key, { kind: 'line', axis, at: line?.at ?? at, ...spanOf([span, own.cross, ...(line ? [line] : [])]) });
		}
		const { before, after } = around(row, own);
		const beside = [
			...(before ? [{ low: before.high, high: own.low, cross: shared(before.cross, own.cross) }] : []),
			...(after ? [{ low: own.high, high: after.low, cross: shared(after.cross, own.cross) }] : [])
		].filter(({ low, high }) => high - low >= SAME);
		const equal = (a: Block, b: Block) => same(a.high - a.low, b.high - b.low);
		const kin = row.gaps.filter((gap) => meets(gap.cross, own.cross) && !beside.some((one) => meets(one, gap)) && beside.some((one) => equal(one, gap)));
		const told = beside.filter((one) => kin.some((gap) => equal(one, gap)) || (beside.length === 2 && equal(beside[0], beside[1])));
		// 양쪽 표시가 어긋나지 않게 끄는 상자의 가운데를 지나는 자리에 나란히 긋는다. 그 자리에 이웃이 없으면 가장 가까운 끝이다
		const level = ({ low, high }: Span) => Math.max(low, Math.min(high, mid(own.cross)));
		return [...found.values(), ...[...told, ...kin].map(({ low, high, cross }): Guide => ({ kind: 'gap', axis, at: level(cross), low, high }))];
	});
}

/**
 * 잡은 상자들을 함께 옮긴 자리. 축마다 이웃이 가까우면 이웃에, 아니면 켜 둔 격자에 맞춘다. snapping이 null이면 끈 자리 그대로다.
 */
export function snapBoxes(boxes: readonly Box[], lead: Box, delta: Point, snapping: Snapping | null, canvas: { w: number; h: number }): { rects: Rect[]; guides: Guide[] } {
	const free = moveBoxes(boxes, lead, delta, false, canvas);
	if (!snapping) return { rects: free, guides: [] };
	const { grid, near, reach } = snapping;
	const whole = (rects: readonly Rect[]): Record<Axis, Span> => {
		const outlines = boxes.map((box, at) => outline({ ...box, ...rects[at] }));
		return { x: spanOf(outlines.map(({ x }) => x)), y: spanOf(outlines.map(({ y }) => y)) };
	};
	const seen = whole(free);
	const plain = grid ? moveBoxes(boxes, lead, delta, true, canvas) : free;
	const place = (by: Record<Axis, number | null>) => {
		// 화면 끝에 막힌 자리에서 잰 거리이므로 거기까지 온 만큼에 더한다
		const to = (axis: Axis) => free[0][axis] - boxes[0][axis] + (by[axis] ?? 0);
		const pulled = moveBoxes(boxes, lead, { x: to('x'), y: to('y') }, false, canvas);
		return plain.map((rect, at) => ({
			...rect, x: by.x === null ? rect.x : tidy(pulled[at].x), y: by.y === null ? rect.y : tidy(pulled[at].y)
		}));
	};
	// 같은 간격은 다른 축에서 나란할 때만 선다. 다른 축을 맞추면서 나란하지 않게 됐거나 화면 끝에 막혔으면 그 축은 물러나, 안내 없이 끌려가지 않는다
	const level = { x: 0, y: 0 };
	for (;;) {
		const by = {
			x: pull(near.x, { ...seen.x, cross: seen.y }, reach, levels[level.x]), y: pull(near.y, { ...seen.y, cross: seen.x }, reach, levels[level.y])
		};
		const rects = place(by);
		const guides = guidesAt(near, whole(rects));
		const lost = axes.filter((axis) => by[axis] !== null && !guides.some((guide) => guide.axis === axis));
		if (!lost.length) return { rects, guides };
		for (const axis of lost) level[axis]++;
	}
}
