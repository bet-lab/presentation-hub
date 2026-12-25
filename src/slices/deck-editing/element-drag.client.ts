// 무대에서 끈 거리를 덧씌울 값으로 바꾼다. 화면 px가 아니라 장면의 px로 셈한다.
import type { ColumnsJson, PickedJson } from './element-tool.wire.ts';
import type { AdjustPatch } from './overlay.client.ts';

/** 옮긴 거리(가로, 세로) */
export type Move = readonly [number, number];
/** near는 붙는 거리다(화면 5px에 해당하는 장면 px). 0이면 붙지 않는다. base는 이 요소의 값이 없을 때 놓이는 자리다 */
export type Drag = { near: number } & (
	| { kind: 'move'; from: PickedJson; move: Move; base: Move }
	| { kind: 'width'; from: PickedJson }
	| { kind: 'columns'; from: ColumnsJson }
);
export type Guides = { x: number | null; y: number | null };
/** patch의 null은 장면이 정한 값으로 돌아온 것이다. split은 옮긴 단 경계의 x다. 옮긴 뒤의 상자는 무대가 실제로 걸어 보고 답한다 */
export type Dragged = { patch: AdjustPatch; guides: Guides; split: number | null };

export const MOVE_LIMIT = 1280;
export const WIDTH_LIMIT = 1280;
const NARROW = 20;

/** 단의 비율로 바로 고르는 것. 화면에 놓인 차례다 */
export const COLUMN_PRESETS = [['1:2', [1, 2]], ['2:3', [2, 3]], ['1:1', [1, 1]], ['3:2', [3, 2]], ['2:1', [2, 1]]] as const;
const SAME_SHARE = 0.006;
/** 끄는 단이 붙는 비율(%) */
const STICKY = [100 / 3, 40, 50, 60, 200 / 3];

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const shareOf = ([left, right]: readonly [number, number]): number => left / (left + right);

/** 끈 거리를 옮긴 자리의 변화로 바꾼다. 돌리거나 키운 묶음 안에서는 값의 가로가 화면의 가로가 아니다 */
function shifted({ shift }: PickedJson, [x, y]: readonly [number, number], by: { x: number; y: number }): [number, number] {
	if (!shift) return [x, y];
	const { x: [a, b], y: [c, d] } = shift;
	const size = a * d - b * c;
	const whole = (value: number): number => clamp(Math.round(value), -MOVE_LIMIT, MOVE_LIMIT) || 0;
	return [whole(x + (by.x * d - by.y * c) / size), whole(y + (by.y * a - by.x * b) / size)];
}

/** 가장자리나 가운데가 near 안의 선에 닿게 더 옮길 거리 */
function stick(edges: readonly number[], lines: readonly number[], near: number): { by: number; line: number } | null {
	let best: { by: number; line: number } | null = null;
	if (near > 0) for (const line of lines) for (const edge of edges) {
		const by = line - edge;
		if (Math.abs(by) <= near && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, line };
	}
	return best;
}

/** 이 요소의 값이 없을 때의 자리로 돌아오면 지운다. 칸 전체를 옮겨 둔 목록에서는 0도 적어야 그 값을 덮는다 */
export const movePatch = ([x, y]: Move, base: Move): AdjustPatch => ({ move: x === base[0] && y === base[1] ? null : [x, y] });

function moveBy(from: PickedJson, move: Move, base: Move, near: number, by: { x: number; y: number }, straight: boolean): Dragged {
	const { box, lines } = from;
	const across = !straight || Math.abs(by.x) > Math.abs(by.y);
	const down = !straight || !across;
	const x = across ? stick([box.x + by.x, box.x + by.x + box.w / 2, box.x + by.x + box.w], lines.x, near) : null;
	const y = down ? stick([box.y + by.y, box.y + by.y + box.h / 2, box.y + by.y + box.h], lines.y, near) : null;
	const to = { x: across ? by.x + (x?.by ?? 0) : 0, y: down ? by.y + (y?.by ?? 0) : 0 };
	return {
		patch: movePatch(shifted(from, move, to), base),
		guides: { x: x?.line ?? null, y: y?.line ?? null }, split: null
	};
}

function widen({ box, lines, unit, width }: PickedJson, near: number, by: number): Dragged {
	const hit = stick([box.x + box.w + by], lines.x, near);
	const now = width?.now ?? 0;
	const next = clamp(Math.round(now + (by + (hit?.by ?? 0)) / unit), NARROW, WIDTH_LIMIT);
	return {
		patch: { width: next === width?.without ? null : next },
		guides: { x: hit?.line ?? null, y: null }, split: null
	};
}

function splitBy({ split, widths, base }: ColumnsJson, near: number, by: number): Dragged {
	const [left, right] = widths;
	const sum = left + right;
	const raw = clamp((left + by) / sum * 100, 15, 85);
	const first = Math.round((near > 0 ? STICKY.find((step) => Math.abs(step - raw) < 1.2) ?? raw : raw) * 10) / 10;
	return {
		patch: { cols: Math.abs(first / 100 - shareOf(base)) < 0.0006 ? null : [first, Math.round((100 - first) * 10) / 10] },
		guides: { x: null, y: null }, split: split + first / 100 * sum - left
	};
}

/** 끈 자리에서 걸 값과 화면에 보일 선. straight면 더 많이 옮긴 한 방향으로만 옮긴다 */
export function dragTo(drag: Drag, by: { x: number; y: number }, straight: boolean): Dragged {
	if (drag.kind === 'move') return moveBy(drag.from, drag.move, drag.base, drag.near, by, straight);
	return drag.kind === 'width' ? widen(drag.from, drag.near, by.x) : splitBy(drag.from, drag.near, by.x);
}

/** 지금 비율과 같은 이름. 없으면 빈 글이다 */
export const presetOf = ({ widths }: ColumnsJson): string =>
	COLUMN_PRESETS.find(([, cols]) => Math.abs(shareOf(cols) - shareOf(widths)) < SAME_SHARE)?.[0] ?? '';

/** 비율 하나를 고른 값. 장면이 정한 비율이면 지운다 */
const colsAt = (share: number, base: readonly [number, number], cols: readonly [number, number]): [number, number] | null =>
	Math.abs(share - shareOf(base)) < SAME_SHARE ? null : [cols[0], cols[1]];

export function presetPatch({ base }: ColumnsJson, name: string): AdjustPatch | null {
	const cols = COLUMN_PRESETS.find(([label]) => label === name)?.[1];
	return cols ? { cols: colsAt(shareOf(cols), base, cols) } : null;
}

/** 좌우를 바꾸면 단 폭도 내용을 따라간다. 글 1 : 그림 2 는 그림 2 : 글 1 이 된다 */
export function flipPatch({ widths, base, swapped }: ColumnsJson): AdjustPatch {
	const share = 1 - shareOf(widths);
	const known = COLUMN_PRESETS.find(([, cols]) => Math.abs(shareOf(cols) - share) < SAME_SHARE)?.[1];
	const first = Math.round(share * 1000) / 10;
	return { swap: swapped ? null : true, cols: colsAt(share, base, known ?? [first, Math.round((100 - first) * 10) / 10]) };
}
