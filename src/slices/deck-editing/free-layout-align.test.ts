import { describe, expect, it } from 'vitest';
import { alignBoxes, distributeBoxes, type Edge } from './free-layout-align.client.ts';
import { boxesIn, dragBox, moveBoxes, outline, type Box, type Point } from './free-layout.client.ts';

const box = (x: number, y: number, width: number, height: number, rotation = 0): Box => ({ kind: 'shape', x, y, width, height, rotation, appear: 0 });
const canvas = { w: 1280, h: 720 };
const put = (boxes: Box[], to: readonly Point[]) => boxes.map((one, i) => ({ ...one, ...to[i] }));
const gaps = (boxes: Box[], axis: 'x' | 'y') => {
	const spans = boxes.map((one) => outline(one)[axis]).sort((a, b) => a.low - b.low);
	return spans.slice(1).map(({ low }, i) => low - spans[i].high);
};
/** 놓은 자리의 목록. 자리가 모자랐으면 시험을 멈춘다 */
function spread(boxes: Box[], axis: 'x' | 'y') {
	const to = distributeBoxes(boxes, axis);
	if ('short' in to) throw new Error('자리가 모자란다: ' + to.short);
	return put(boxes, to);
}

describe('보이는 외곽', () => {
	it.each([[0, 100, 200, 300, 260], [90, 170, 130, 230, 330], [180, 100, 200, 300, 260]])('%d도 돌린 상자의 끝을 잰다', (rotation, left, top, right, bottom) => {
		const { x, y } = outline(box(100, 200, 200, 60, rotation));
		for (const [now, want] of [[x.low, left], [y.low, top], [x.high, right], [y.high, bottom]]) expect(now).toBeCloseTo(want, 9);
	});
	it('30도 돌리면 폭과 높이가 두 변이 드리운 길이의 합이다', () => {
		const { x, y } = outline(box(0, 0, 200, 100, 30));
		expect(x.high - x.low).toBeCloseTo(200 * Math.sqrt(3) / 2 + 50, 9);
		expect(y.high - y.low).toBeCloseTo(100 + 50 * Math.sqrt(3), 9);
	});
	it('둘러싼 상자는 외곽이 모두 든 것만이다', () => {
		const shown = [box(0, 0, 40, 40), box(50, 10, 40, 40), box(20, 60, 60, 20, 90)].map((one, index) => ({ index, box: one }));
		expect(boxesIn(shown, { x: 0, y: 0, width: 95, height: 55 })).toEqual([0, 1]);
		expect(boxesIn(shown, { x: 0, y: 0, width: 95, height: 95 })).toEqual([0, 1]);
		expect(boxesIn(shown, { x: 0, y: 0, width: 95, height: 101 })).toEqual([0, 1, 2]);
	});
});

describe('끝과 가운데 맞추기', () => {
	const three = [box(80, 236, 420, 211), box(548.25, 290.5, 240, 121), box(860, 262, 340, 171)];
	const at = (one: Box, edge: Edge) => {
		const { x, y } = outline(one);
		return { left: x.low, center: (x.low + x.high) / 2, right: x.high, top: y.low, middle: (y.low + y.high) / 2, bottom: y.high }[edge];
	};
	it.each([['left', 80], ['center', 640], ['right', 1200], ['top', 236], ['middle', 341.5], ['bottom', 447]] as const)('고른 것끼리 %s 은 모두를 감싼 외곽을 따른다', (edge, want) => {
		const next = put(three, alignBoxes(three, edge, 'picks', canvas));
		for (const one of next) expect(at(one, edge)).toBeCloseTo(want, 4);
		// 다른 축의 자리는 그대로다
		const other = edge === 'left' || edge === 'center' || edge === 'right' ? 'y' : 'x';
		expect(next.map((one) => one[other])).toEqual(three.map((one) => one[other]));
	});
	it.each([['left', 0], ['center', 640], ['right', 1280], ['top', 0], ['middle', 360], ['bottom', 720]] as const)('슬라이드 기준 %s 은 하나만 골라도 된다', (edge, want) => {
		const [next] = put([three[1]], alignBoxes([three[1]], edge, 'slide', canvas));
		expect(at(next, edge)).toBeCloseTo(want, 4);
	});
	it('돌린 상자는 돌린 뒤 보이는 끝을 맞춘다', () => {
		const boxes = [box(100, 100, 200, 100), box(400, 300, 200, 100, 30), box(700, 200, 200, 100, 90)];
		const next = put(boxes, alignBoxes(boxes, 'top', 'picks', canvas));
		for (const one of next) expect(at(one, 'top')).toBeCloseTo(100, 4);
		// 90도 돌린 상자는 폭 100, 높이 200으로 보인다. 저장하는 자리는 돌리기 전의 왼쪽 위다
		expect(next[2]).toMatchObject({ x: 700, y: 150 });
	});
	it('이미 맞은 상자는 소수점 찌꺼기 없이 그대로 둔다', () => {
		const boxes = [box(0.1, 0.2, 10, 10, 90), box(50, 0.2, 10, 10)];
		const next = alignBoxes(boxes, 'top', 'picks', canvas);
		expect(next).toEqual([{ x: 0.1, y: 0.2 }, { x: 50, y: 0.2 }]);
	});
});

describe('빈 간격 나누기', () => {
	it('크기가 다른 셋의 양 끝을 두고 두 간격을 같게 한다. 고른 차례와는 무관하다', () => {
		const boxes = [box(860, 262, 340, 171), box(80, 236, 420, 211), box(548, 290, 240, 121)];
		const next = spread(boxes, 'x');
		expect(next).toEqual([boxes[0], boxes[1], { ...boxes[2], x: 560 }]);
		expect(gaps(next, 'x')).toEqual([60, 60]);
	});
	it('세로도 같은 규칙이고, 나누어떨어지지 않아도 간격이 같다', () => {
		const boxes = [box(0, 10.5, 50, 20), box(0, 33, 50, 41), box(0, 90, 50, 13), box(0, 300, 50, 60)];
		const next = spread(boxes, 'y');
		expect(next[0]).toEqual(boxes[0]);
		expect(next[3]).toEqual(boxes[3]);
		const [first, ...rest] = gaps(next, 'y');
		for (const gap of rest) expect(gap).toBeCloseTo(first, 3);
	});
	it.each([30, 90])('%d도 돌린 상자는 보이는 외곽 사이를 잰다', (rotation) => {
		const boxes = [box(40, 200, 200, 100), box(400, 200, 200, 80, rotation), box(1000, 200, 200, 100)];
		const [left, right] = gaps(spread(boxes, 'x'), 'x');
		expect(left).toBeCloseTo(right, 3);
	});
	it('자리가 모자라면 옮기지 않고 모자란 길이를 준다. 딱 맞닿는 것은 된다', () => {
		expect(distributeBoxes([box(0, 0, 100, 10), box(80, 0, 100, 10), box(170, 0, 100, 10)], 'x')).toEqual({ short: 30 });
		expect(spread([box(0, 0, 100, 10), box(80, 0, 100, 10), box(200, 0, 100, 10)], 'x').map(({ x }) => x)).toEqual([0, 100, 200]);
		// 하나가 나머지를 다 덮으면 사이에 놓을 자리가 없다
		expect(distributeBoxes([box(0, 0, 300, 10), box(10, 0, 20, 10), box(100, 0, 20, 10)], 'x')).toEqual({ short: 40 });
	});
});

describe('함께 옮기기', () => {
	const boxes = [box(20, 30, 80, 40), box(200, 100.5, 60, 60)];
	it('잡은 상자를 격자에 맞추고 나머지는 사이를 지킨다', () => {
		expect(moveBoxes(boxes, boxes[0], { x: 10, y: 3 }, true, canvas)).toEqual([{ x: 32, y: 32, width: 80, height: 40 }, { x: 212, y: 102.5, width: 60, height: 60 }]);
	});
	it('하나라도 화면 끝에 닿으면 모두 멈춰 모양을 지킨다', () => {
		expect(moveBoxes(boxes, boxes[1], { x: -900, y: 900 }, false, canvas)).toMatchObject([{ x: 0, y: 589.5 }, { x: 180, y: 660 }]);
	});
	it('돌린 상자는 돌린 뒤 보이는 외곽까지만 가고, 함께 가는 상자도 거기서 멈춘다', () => {
		// 90도 돌린 100×200은 화면에서 40–240 × 170–270을 덮는다
		const pair = [box(90, 120, 100, 200, 90), box(460, 130, 100, 80)];
		expect(moveBoxes(pair, pair[0], { x: -900, y: -900 }, false, canvas)).toMatchObject([{ x: 50, y: -10 }, { x: 420, y: 0 }]);
		expect(dragBox(pair[0], null, { x: -900, y: 900 }, false, canvas)).toMatchObject({ x: 50, y: 570 });
	});
	it('이미 밖에 걸친 상자는 더 나가지 않고, 안으로는 들어온다', () => {
		const over = [box(-30, 10, 80, 40), box(200, 10, 80, 40)];
		expect(moveBoxes(over, over[1], { x: -20, y: 0 }, false, canvas)).toMatchObject([{ x: -30 }, { x: 200 }]);
		expect(moveBoxes(over, over[1], { x: 20, y: 0 }, false, canvas)).toMatchObject([{ x: -10 }, { x: 220 }]);
	});
	it('움직이지 않은 축은 격자로 보내지 않는다', () => {
		expect(moveBoxes(boxes, boxes[0], { x: 8, y: 0 }, true, canvas)).toMatchObject([{ x: 32, y: 30 }, { x: 212, y: 100.5 }]);
	});
});
