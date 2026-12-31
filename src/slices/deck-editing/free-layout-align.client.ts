/**
 * 고른 상자들의 끝과 가운데를 맞추고 빈 간격을 고르게 나눈다. 돌린 상자는 돌린 뒤 보이는 외곽으로 셈하고, 돌려주는 것은 상자마다 새 자리뿐이다.
 * 장면의 px로만 셈하므로 화면 배율이 달라도 결과가 같다.
 */
import { moved, outline, spanOf, type Axis, type Box, type Point, type Span } from './free-layout.client.ts';

export type Edge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
/** 고른 것끼리 맞추면 모두를 감싼 외곽이, 아니면 슬라이드가 기준이다 */
export type AlignBase = 'picks' | 'slide';

const edges: Record<Edge, readonly [Axis, (span: Span) => number]> = {
	left: ['x', ({ low }) => low], center: ['x', ({ low, high }) => (low + high) / 2], right: ['x', ({ high }) => high],
	top: ['y', ({ low }) => low], middle: ['y', ({ low, high }) => (low + high) / 2], bottom: ['y', ({ high }) => high]
};
/** 셈의 찌꺼기로 자리가 모자라다고 하지 않는다 */
const EPSILON = 1e-6;

export function alignBoxes(boxes: readonly Box[], edge: Edge, base: AlignBase, canvas: { w: number; h: number }): Point[] {
	const [axis, at] = edges[edge];
	const spans = boxes.map((box) => outline(box)[axis]);
	const whole = base === 'slide' ? { low: 0, high: axis === 'x' ? canvas.w : canvas.h } : spanOf(spans);
	return boxes.map((box, i) => moved(box, axis, at(whole) - at(spans[i])));
}

/**
 * 왼쪽 끝 상자와 오른쪽 끝 상자는 두고 그 사이의 상자를 가운데가 놓인 차례대로 놓는다. 겹치지 않고는 놓을 수 없으면 모자란 길이를 준다.
 */
export function distributeBoxes(boxes: readonly Box[], axis: Axis): Point[] | { short: number } {
	const rows = boxes.map((box, index) => ({ index, ...outline(box)[axis] }));
	const [first] = rows.toSorted((a, b) => a.low - b.low || a.high - b.high);
	const [last] = rows.toSorted((a, b) => b.high - a.high || b.low - a.low);
	const between = rows.filter((row) => row !== first && row !== last).sort((a, b) => a.low + a.high - b.low - b.high || a.index - b.index);
	const filled = between.reduce((sum, { low, high }) => sum + high - low, 0);
	// 하나가 나머지를 모두 덮으면 사이가 없으므로 나머지의 길이만큼 모자란다
	const free = first === last ? -filled : last.low - first.high - filled;
	if (free < -EPSILON) return { short: -free };
	const gap = Math.max(0, free) / (between.length + 1);
	const by = new Map<number, number>();
	let next = first.high + gap;
	for (const { index, low, high } of between) {
		by.set(index, next - low);
		next += high - low + gap;
	}
	return boxes.map((box, index) => moved(box, axis, by.get(index) ?? 0));
}
