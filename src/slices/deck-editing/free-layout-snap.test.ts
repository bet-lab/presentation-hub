import { describe, expect, it } from 'vitest';
import { outline, spanOf, type Box } from './free-layout.client.ts';
import { guidesAt, neighborsOf, snapBoxes } from './free-layout-snap.client.ts';

const box = (x: number, y: number, width: number, height: number, rotation = 0): Box => ({ kind: 'image', x, y, width, height, rotation, appear: 0 });
const canvas = { w: 1280, h: 720 };
/** 끌어 놓은 자리와 그때 보이는 안내 */
function drop(held: Box[], rest: Box[], delta: { x: number; y: number }, more: { grid?: boolean; reach?: number; lead?: number } = {}) {
	const near = neighborsOf(rest, canvas);
	const { rects, guides } = snapBoxes(held, held[more.lead ?? 0], delta, { grid: more.grid ?? false, near, reach: more.reach ?? 6 }, canvas);
	return { rects, guides, boxes: held.map((one, at) => ({ ...one, ...rects[at] })) };
}
const lines = (guides: ReturnType<typeof guidesAt>, axis: 'x' | 'y') => guides.filter((one) => one.kind === 'line' && one.axis === axis).map(({ at }) => at);
const gaps = (guides: ReturnType<typeof guidesAt>, axis: 'x' | 'y') => guides.filter((one) => one.kind === 'gap' && one.axis === axis).map(({ low, high }) => high - low);

describe('이웃의 끝과 가운데', () => {
	const other = box(700, 400, 200, 100);
	// 높이 60, 폭 120인 상자의 끝과 가운데가 이웃의 것과 3px 떨어진 자리
	it.each([
		['위', { x: 100, y: 397 }, 'y', 400, 400], ['아래', { x: 100, y: 443 }, 'y', 500, 440], ['세로 가운데', { x: 100, y: 417 }, 'y', 450, 420],
		['왼쪽', { x: 703, y: 100 }, 'x', 700, 700], ['오른쪽', { x: 777, y: 100 }, 'x', 900, 780], ['가로 가운데', { x: 743, y: 100 }, 'x', 800, 740]
	] as const)('%s이 가까우면 그 선에 놓고 선을 보인다', (_, to, axis, at, want) => {
		const held = box(10, 10, 120, 60);
		const { rects: [rect], guides } = drop([held], [other], { x: to.x - 10, y: to.y - 10 });
		expect(rect[axis]).toBe(want);
		expect(rect[axis === 'x' ? 'y' : 'x']).toBe(axis === 'x' ? 100 : 100);
		expect(lines(guides, axis)).toEqual([at]);
		// 선은 두 상자를 모두 지난다
		const [line] = guides;
		const cross = axis === 'x' ? 'y' : 'x';
		const both = spanOf([outline(other)[cross], outline({ ...held, ...rect })[cross]]);
		expect(line).toMatchObject(both);
	});
	it('닿는 거리 밖이면 끈 자리 그대로이고 안내도 없다', () => {
		const { rects, guides } = drop([box(10, 10, 120, 60)], [other], { x: 90, y: 383 });
		expect(rects[0]).toMatchObject({ x: 100, y: 393 });
		expect(guides).toEqual([]);
	});
	it('슬라이드의 가운데에도 맞춘다', () => {
		const { rects, guides } = drop([box(10, 10, 120, 60)], [], { x: 573, y: 317 });
		expect(rects[0]).toMatchObject({ x: 580, y: 330 });
		expect(guides).toEqual([{ kind: 'line', axis: 'x', at: 640, low: 0, high: 720 }, { kind: 'line', axis: 'y', at: 360, low: 0, high: 1280 }]);
	});
	it.each([[0, 260], [30, 260], [90, 260]])('%d도 돌린 상자와 이웃은 보이는 외곽으로 맞춘다', (rotation, top) => {
		const still = box(700, top, 200, 100, rotation), held = box(100, 100, 160, 80, rotation);
		const want = outline(still).y.low;
		const { boxes, guides } = drop([held], [still], { x: 40, y: want - outline(held).y.low + 4 });
		expect(outline(boxes[0]).y.low).toBeCloseTo(want, 3);
		expect(lines(guides, 'y').some((at) => Math.abs(at - want) < 0.01)).toBe(true);
	});
	it('가까운 후보 가운데 가장 가까운 선에 놓는다', () => {
		const { rects } = drop([box(10, 10, 120, 60)], [other, box(1000, 405, 90, 40)], { x: 90, y: 394 });
		expect(rects[0].y).toBe(405);
	});
});

describe('같은 간격', () => {
	it('크기가 다른 두 상자 사이에서는 양쪽 간격이 같은 자리에 놓고, 두 간격을 보인다', () => {
		const left = box(60, 200, 320, 180), right = box(860, 230, 240, 120);
		const { boxes: [mid], guides } = drop([box(500, 500, 200, 260)], [left, right], { x: 16, y: -290 });
		expect(mid.x).toBe(520);
		expect([mid.x - 380, 860 - mid.x - 200]).toEqual([140, 140]);
		expect(gaps(guides, 'x')).toEqual([140, 140]);
		// 두 표시를 끄는 상자의 가운데 높이에 나란히 긋는다
		expect(new Set(guides.filter(({ kind }) => kind === 'gap').map(({ at }) => at))).toEqual(new Set([mid.y + 130]));
	});
	it('돌린 상자는 보이는 외곽 사이의 간격이 같다', () => {
		const left = box(60, 200, 320, 180, 30), right = box(900, 230, 240, 120, 90), held = box(520, 500, 200, 100, 30);
		const a = outline(left).x.high, b = outline(right).x.low, own = outline(held).x;
		const { boxes, guides } = drop([held], [left, right], { x: (a + b - own.low - own.high) / 2 + 3, y: -260 });
		const now = outline(boxes[0]).x;
		expect(now.low - a).toBeCloseTo(b - now.high, 3);
		expect(gaps(guides, 'x')).toHaveLength(2);
	});
	it.each(['x', 'y'] as const)('나란한 두 상자 다음에 놓으면 그 둘의 간격을 %s 축으로 잇는다', (axis) => {
		const on = (at: number, size: number) => axis === 'x' ? box(at, 100, size, 100) : box(100, at, 100, size);
		const by = (value: number) => axis === 'x' ? { x: value, y: 30 } : { x: 30, y: value };
		const rest = [on(100, 100), on(240, 60)];
		// 40px 떨어진 둘의 뒤와 앞
		const after = drop([on(400, 80)], rest, by(-62));
		expect(after.rects[0][axis]).toBe(340);
		expect(gaps(after.guides, axis)).toEqual([40, 40]);
		const before = drop([on(500, 50)], rest.map((one) => ({ ...one, [axis]: Number(one[axis]) + 200 })), by(-292));
		expect(before.rects[0][axis]).toBe(210);
		expect(gaps(before.guides, axis)).toEqual([40, 40]);
	});
	it('옆줄에 있어 나란하지 않은 상자와는 간격을 재지 않는다', () => {
		const { rects, guides } = drop([box(500, 500, 200, 100)], [box(60, 100, 320, 80), box(860, 100, 240, 80)], { x: 17, y: 5 });
		expect(rects[0].x).toBe(517);
		expect(gaps(guides, 'x')).toEqual([]);
	});
	it('세로를 맞추면서 옆줄로 비켜나면 가로는 끌려가지 않는다', () => {
		// 두 이웃의 아래끝 200에 맞으면 더는 나란하지 않아 양쪽 간격 50의 근거가 없다
		const { rects, guides } = drop([box(500, 500, 100, 100)], [box(100, 100, 100, 100), box(400, 100, 100, 100)], { x: -247, y: -302 });
		expect(rects[0]).toMatchObject({ x: 253, y: 200 });
		expect(guides.map(({ axis }) => axis)).toEqual(['y']);
	});
	it('같은 간격이 서지 않게 되면 닿는 거리 안의 끝이나 가운데에 맞춘다', () => {
		const { rects, guides } = drop([box(500, 500, 100, 100)], [box(100, 100, 100, 100), box(400, 100, 100, 100), box(257, 500, 60, 60)], { x: -247, y: -302 });
		expect(rects[0]).toMatchObject({ x: 257, y: 200 });
		expect(lines(guides, 'x')).toEqual([257]);
	});
});

describe('격자와 화면 끝', () => {
	const other = box(701, 401, 200, 100);
	it('이웃이 가까운 축은 이웃을, 아닌 축은 격자를 따른다', () => {
		const { rects, guides } = drop([box(10, 10, 120, 60)], [other], { x: 93, y: 389 }, { grid: true });
		expect(rects[0]).toMatchObject({ x: 104, y: 401 });
		expect(guides.map(({ axis }) => axis)).toEqual(['y']);
	});
	it('맞춤을 끄면 이웃도 격자도 따르지 않는다', () => {
		const near = neighborsOf([other], canvas), held = [box(10, 10, 120, 60)];
		expect(snapBoxes(held, held[0], { x: 93, y: 389 }, null, canvas)).toEqual({ rects: [{ x: 103, y: 399, width: 120, height: 60 }], guides: [] });
		expect(near.x.lines).toHaveLength(4);
	});
	it('화면 끝에 막혀 맞추지 못한 선은 보이지 않는다', () => {
		// 이웃이 화면 밖으로 나가 있다
		const { rects, guides } = drop([box(100, 300, 100, 100)], [box(-3, 100, 80, 50)], { x: -110, y: 0 });
		expect(rects[0].x).toBe(0);
		expect(lines(guides, 'x')).toEqual([]);
	});
	it('여럿을 끌면 감싼 외곽을 맞추고 서로의 사이는 그대로다', () => {
		const held = [box(100, 100, 100, 100), box(260, 140, 80, 120, 90)];
		const before = outline(held[1]).x.low - outline(held[0]).x.low;
		const { boxes, guides } = drop(held, [box(700, 500, 200, 100)], { x: 0, y: 396 }, { lead: 1 });
		expect(outline(boxes[0]).y.low).toBe(500);
		expect(outline(boxes[1]).x.low - outline(boxes[0]).x.low).toBeCloseTo(before, 3);
		expect(lines(guides, 'y')).toContain(500);
		expect(boxes.map(({ width, height, rotation }) => [width, height, rotation])).toEqual(held.map(({ width, height, rotation }) => [width, height, rotation]));
	});
	it('화면 배율만 다르면 같은 자리에 놓는다', () => {
		const at = [0.4, 0.75, 1, 2].map((scale) => drop([box(10, 10, 120, 60)], [other], { x: 90, y: 391 + 2 / scale }, { reach: 6 / scale }).rects[0].y);
		expect(new Set(at)).toEqual(new Set([401]));
	});
});
