import type { JsonObject, JsonValue, SegmentJson } from './format.wire.ts';
import { isJsonObject } from './props.values.ts';
import type { Rect } from './free-layout.wire.ts';
import type { PreviewTargetJson } from './preview.client.ts';

export type Box = Rect & JsonObject & { rotation: number; appear: number; kind: string };
export type Point = { x: number; y: number };
const directions = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] } as const;
export type Corner = keyof typeof directions;
export type Drawing = { box: Box; index: number };
export type Hit = { index: number; corner: Corner | null };
const order = Object.keys(directions).filter((key): key is Corner => key in directions);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function isBox(value: unknown): value is Box {
	return isJsonObject(value) && typeof value.kind === 'string' && ['text', 'shape', 'image', 'video'].includes(value.kind) &&
		['x', 'y', 'width', 'height', 'rotation', 'appear'].every((k) => Number.isFinite(value[k]));
}

/** 원본 목록 번호를 잃지 않는다. 화면에 보이지 않는 상자는 잡거나 앞으로 옮길 수 없다. */
export function shownBoxes(segment: Pick<SegmentJson, 'props' | 'beats'>, progress: number): Drawing[] {
	const boxes = segment.props.boxes;
	if (!Array.isArray(boxes)) return [];
	return boxes.flatMap((box, index) => {
		if (!isBox(box)) return [];
		const at = box.appear === 0 ? 0 : segment.beats[box.appear - 1]?.at;
		return at !== undefined && at <= progress ? [{ index, box }] : [];
	});
}

/** 새 그림이 오기 전에 편집 자료로 셈한, 그 자리에서 보일 상자. 다른 구간이거나 전환 중이면 null이다 */
export function boxesAt(segment: SegmentJson, target: PreviewTargetJson | null): Drawing[] | null {
	if (!target || target.segment !== segment.id || 't' in target) return null;
	const progress = 'progress' in target ? target.progress : target.beat ? segment.beats[target.beat - 1]?.at : segment.range?.[0] ?? 0;
	return progress === undefined ? null : shownBoxes(segment, progress);
}

/**
 * 구간의 장면이 받는 크기와, 그 장면이 무대에 놓인 배율과 자리. 만든 모양을 그대로 두는 구간이면 줄여서 가운데에 놓인다.
 * stage 의 fitScene 과 같은 식이다(tests/contract/free-layout-tools.test.ts 가 대조한다)
 */
export function sceneSpace(deck: { w: number; h: number }, { canvas }: Pick<SegmentJson, 'canvas'>) {
	const { w, h } = canvas && canvas.fit === undefined ? canvas : deck;
	const s = Math.min(deck.w / w, deck.h / h);
	return { w, h, s, ox: (deck.w - w * s) / 2, oy: (deck.h - h * s) / 2 };
}

function rotate({ x, y }: Point, degrees: number): Point {
	const angle = (degrees % 360) * Math.PI / 180;
	return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
}

export function corners(box: Box) {
	function corner(key: Corner) {
		const [u, v] = directions[key];
		const p = rotate({ x: u * box.width / 2, y: v * box.height / 2 }, box.rotation);
		return { x: box.x + box.width / 2 + p.x, y: box.y + box.height / 2 + p.y };
	}
	return { nw: corner('nw'), ne: corner('ne'), se: corner('se'), sw: corner('sw') };
}

export type Axis = 'x' | 'y';
export type Span = { low: number; high: number };

/** 값들을 모두 품는 범위 */
export const spanOf = (spans: readonly Span[]): Span =>
	({ low: Math.min(...spans.map(({ low }) => low)), high: Math.max(...spans.map(({ high }) => high)) });

/** 돌린 뒤 보이는 외곽 */
export function outline(box: Box): Record<Axis, Span> {
	const points = Object.values(corners(box));
	const along = (axis: Axis) => spanOf(points.map((point) => ({ low: point[axis], high: point[axis] })));
	return { x: along('x'), y: along('y') };
}

/** 셈에서 생긴 소수점 찌꺼기를 저장하지 않는다 */
export const tidy = (value: number) => Math.round(value * 1e4) / 1e4 || 0;

/** 한 축으로 옮긴 자리. 옮길 거리가 찌꺼기뿐이면 적힌 값을 그대로 둔다 */
export const moved = ({ x, y }: Point, axis: Axis, by: number): Point =>
	Math.abs(by) < 1e-6 ? { x, y } : { x, y, [axis]: tidy((axis === 'x' ? x : y) + by) };

/** 외곽이 그 안에 모두 든 상자의 번호 */
export function boxesIn(shown: Drawing[], { x, y, width, height }: Rect): number[] {
	return shown.flatMap(({ box, index }) => {
		const seen = outline(box);
		return seen.x.low >= x && seen.x.high <= x + width && seen.y.low >= y && seen.y.high <= y + height ? [index] : [];
	});
}

/** 선택 손잡이가 우선이다. 작은 상자에서 여러 손잡이가 닿으면 가장 가까운 것을 쓴다. */
export function hitBox(shown: Drawing[], point: Point, selected: number | null, radius: number): Hit | null {
	const current = shown.find(({ index }) => index === selected);
	if (current) {
		const vertices = corners(current.box);
		let best: Hit | null = null;
		for (const corner of order) {
			const dist = Math.hypot(point.x - vertices[corner].x, point.y - vertices[corner].y);
			if (dist <= radius) {
				best = { index: current.index, corner };
				radius = dist;
			}
		}
		if (best) return best;
	}
	for (const { box, index } of shown.toReversed()) {
		const w = box.width / 2, h = box.height / 2;
		const p = rotate({ x: point.x - box.x - w, y: point.y - box.y - h }, -box.rotation);
		if (Math.abs(p.x) > w || Math.abs(p.y) > h) continue;
		if (box.shape === 'ellipse' && (p.x / w) ** 2 + (p.y / h) ** 2 > 1) continue;
		return { index, corner: null };
	}
	return null;
}

/** 새로 놓을 상자. 그림과 영상은 매체를 고른 뒤에만 만들 수 있다 */
export type NewBox = { kind: 'text' } | { kind: 'shape' } | { kind: 'image' | 'video'; src: string };
/** 종류마다 처음 놓는 크기. 글은 두 줄, 그림과 영상은 16:9다 */
const FRESH: Record<NewBox['kind'], [number, number]> = { text: [480, 80], image: [480, 270], shape: [320, 180], video: [480, 270] };
export const boxKinds: readonly NewBox['kind'][] = ['text', 'image', 'shape', 'video'];
/** 고른 상자에서 비켜 놓는 거리 */
export const step = 24;

function contents(what: NewBox): JsonObject {
	if (what.kind === 'text') return { text: '글', color: '--color-text-primary', font: '--font-sans' };
	if (what.kind === 'shape') return { shape: 'rect', fill: '--color-accent-muted', stroke: '--color-accent-muted' };
	return { src: what.src, alt: '' };
}

/**
 * 목록에 더할 상자. 고른 상자에서 조금 비켜, 고른 것이 없으면 가운데에 놓는다. 그 자리에 상자가 있으면 빈 자리가 나올 때까지 같은 쪽으로 더
 * 비키고, 화면 끝에 닿으면 벽에 부딪힌 공처럼 방향을 돌린다. at을 주면 비키지 않고 그 자리를 가운데로 삼되 화면 안에 둔다.
 */
export function newBox(boxes: readonly JsonValue[], chosen: number, canvas: { w: number; h: number }, what: NewBox, at?: Point): JsonObject {
	const [w, h] = FRESH[what.kind];
	const scale = Math.min(1, canvas.w * 0.75 / w, canvas.h * 0.75 / h);
	const width = Math.round(w * scale), height = Math.round(h * scale);
	const right = canvas.w - width, bottom = canvas.h - height;
	const made = (x: number, y: number) => ({ kind: what.kind, x, y, width, height, rotation: 0, appear: 0, ...contents(what) });
	if (at) return made(clamp(Math.round(at.x - width / 2), 0, right), clamp(Math.round(at.y - height / 2), 0, bottom));
	const from = boxes[chosen];
	const taken = new Set(boxes.filter(isBox).map(({ x, y }) => x + ',' + y));
	let x = Math.round(right / 2), y = Math.round(bottom / 2), dx = step, dy = step;
	const next = () => {
		if (x + dx < 0 || x + dx > right) dx = -dx;
		if (y + dy < 0 || y + dy > bottom) dy = -dy;
		x += dx;
		y += dy;
	};
	if (isBox(from)) {
		x = Math.round(clamp(from.x, 0, right));
		y = Math.round(clamp(from.y, 0, bottom));
		next();
	}
	// 한 자리는 두 대각선을 오가며 많아야 네 번 지나므로, 상자 수의 네 배면 빈 자리가 나온다.
	for (let tries = 4 * taken.size; tries > 0 && taken.has(x + ',' + y); tries--) next();
	return made(x, y);
}

/** 매번 누른 시점에서 다시 계산한다. 크기는 상자 축에서 바꾸고 이동한 대각선의 절반만큼 중심을 옮긴다. */
export function dragBox(box: Box, corner: Corner | null, delta: Point, grid: boolean, canvas: { w: number; h: number }): Rect {
	const { x, y, width, height, rotation } = box;
	if (!delta.x && !delta.y) return { x, y, width, height };
	const snap = (n: number) => grid ? Math.round(n / 8) * 8 : n;
	if (!corner) {
		const limit = (value: number, by: number, end: number) => by === 0 ? value :
			clamp(snap(value + by), Math.min(0, end, value), Math.max(0, end, value));
		return { x: limit(x, delta.x, canvas.w - width), y: limit(y, delta.y, canvas.h - height), width, height };
	}
	const [u, v] = directions[corner];
	const local = rotate(delta, -rotation);
	const w = Math.max(1, snap(width + local.x * u));
	const h = Math.max(1, snap(height + local.y * v));
	const center = rotate({ x: (w - width) * u / 2, y: (h - height) * v / 2 }, rotation);
	return { x: x + (width - w) / 2 + center.x, y: y + (height - h) / 2 + center.y, width: w, height: h };
}

/** 여러 상자를 사이를 지키며 함께 옮긴다. 격자에는 잡은 상자를 맞추고, 하나라도 화면 끝에 닿으면 모두 멈춘다. */
export function moveBoxes(boxes: readonly Box[], lead: Box, delta: Point, grid: boolean, canvas: { w: number; h: number }): Rect[] {
	if (boxes.length === 1) return [dragBox(boxes[0], null, delta, grid, canvas)];
	const shift = (axis: Axis) => {
		const by = delta[axis];
		if (!by) return 0;
		const rooms = boxes.map((box) => {
			const at = box[axis], end = axis === 'x' ? canvas.w - box.width : canvas.h - box.height;
			return { low: Math.min(0, end - at, -at), high: Math.max(0, end - at, -at) };
		});
		const to = grid ? Math.round((lead[axis] + by) / 8) * 8 - lead[axis] : by;
		return clamp(to, Math.max(...rooms.map(({ low }) => low)), Math.min(...rooms.map(({ high }) => high)));
	};
	const x = shift('x'), y = shift('y');
	return boxes.map((box) => ({ ...moved(moved(box, 'x', x), 'y', y), width: box.width, height: box.height }));
}
