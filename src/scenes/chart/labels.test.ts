import { describe, expect, it } from 'vitest';
import { legendWidth, linesOf, nameRoom, placeLabels, standsBeside, valueStep, type Block, type ValueMark } from './labels.ts';
import { tickText } from './scale.ts';

// 차트의 값 글을 놓는 자리. 겹치는 글을 빼는 일과 글자 크기를 줄이는 일을 값으로 본다.

const plot = { width: 1000, height: 300 };
const canvas = { width: 1280, height: 720 };
const mark = (series: number, category: number, x: number, y: number, text = '50.0'): ValueMark =>
	({ series, category, text, x, y, sides: ['above', 'below'] });
const at = (labels: readonly { series: number; category: number; side: string }[]) => labels.map(({ series, category, side }) => `${series}-${category} ${side}`);

describe('placeLabels', () => {
	it('자리가 넉넉하면 모두 라벨 글자로 앞선 쪽에 놓는다', () => {
		const { small, labels } = placeLabels([mark(0, 0, 0.2, 0.5), mark(0, 1, 0.5, 0.4), mark(0, 2, 0.8, 0.3)], [], plot);
		expect(small).toBe(false);
		expect(at(labels)).toEqual(['0-0 above', '0-1 above', '0-2 above']);
	});

	it('앞에 놓은 글과 겹치면 다른 쪽에 놓고, 그래도 겹치면 뺀다', () => {
		const crowded = [mark(0, 0, 0.5, 0.5), mark(1, 0, 0.5, 0.5), mark(2, 0, 0.5, 0.5)];
		const { small, labels } = placeLabels(crowded, [], plot);
		expect(small).toBe(true);
		expect(at(labels)).toEqual(['0-0 above', '1-0 below']);
	});

	it('이웃한 막대를 덮는 글은 놓지 않고, 제 막대는 보지 않는다', () => {
		const tall: Block = { series: 1, category: 0, left: 0.505, right: 0.55, top: 0.1, bottom: 1 };
		const own: Block = { series: 0, category: 0, left: 0.455, right: 0.5, top: 0.6, bottom: 1 };
		const bar: ValueMark = { ...mark(0, 0, 0.4775, 0.6, '1,234,567'), sides: ['above'] };
		expect(placeLabels([bar], [own], plot).labels).toHaveLength(1);
		expect(placeLabels([bar], [own, tall], plot).labels).toHaveLength(0);
	});

	it('바닥에 닿은 골의 값처럼 그림 상자의 아래 끝을 넘는 글이 있으면 알린다', () => {
		const valley = (y: number): ValueMark => ({ ...mark(0, 0, 0.5, y), sides: ['below', 'above'] });
		expect(placeLabels([valley(1)], [], plot).low).toBe(true);
		expect(placeLabels([valley(0.92)], [], plot).low).toBe(true);
		expect(placeLabels([valley(0.8)], [], plot).low).toBe(false);
		expect(placeLabels([mark(0, 0, 0.5, 1)], [], plot).low).toBe(false);
	});

	it('그림 상자의 왼쪽과 오른쪽 끝을 넘는 글은 놓지 않는다', () => {
		expect(placeLabels([mark(0, 0, 0.005, 0.5), mark(0, 1, 0.995, 0.5)], [], plot).labels).toEqual([]);
	});

	it('놓은 글끼리는 어떤 자리에서도 겹치지 않는다', () => {
		const marks = Array.from({ length: 6 }, (_, j) => Array.from({ length: 12 }, (_, i) => mark(j, i, (i + 0.5) / 12, ((i * 7 + j * 3) % 10) / 10))).flat();
		const { labels } = placeLabels(marks, [], plot);
		expect(labels.length).toBeGreaterThan(12);
		for (const [i, a] of labels.entries()) {
			for (const b of labels.slice(i + 1)) {
				if (Math.abs(a.x - b.x) * plot.width > 39) continue;
				const top = ({ y, side }: typeof a) => y * plot.height + (side === 'above' ? -25 : 9);
				expect(Math.abs(top(a) - top(b)), `${a.series}-${a.category} ${b.series}-${b.category}`).toBeGreaterThanOrEqual(18 - 1e-9);
			}
		}
	});
});

describe('standsBeside', () => {
	const long = '연간 단위 면적당 1차 에너지 소요량 (kWh/m²·년)';

	it('자동이면 눈금 옆에 세우고, 그림의 높이보다 긴 이름은 축 위에 눕힌다', () => {
		expect(standsBeside('auto', '켜진 칸 (%)', 340)).toBe(true);
		expect(standsBeside('auto', long, 340)).toBe(false);
		expect(standsBeside('auto', long, 700)).toBe(true);
	});

	it('같은 글자 수라도 한글 이름을 로마자 이름보다 길게 센다', () => {
		expect(standsBeside('auto', 'Heat demand', 220)).toBe(true);
		expect(standsBeside('auto', '난방에너지요구량합계', 220)).toBe(true);
		expect(standsBeside('auto', '난방에너지요구량의합계', 220)).toBe(false);
	});

	it('제목이 여러 줄이면 그만큼 짧은 이름만, 없으면 그 자리만큼 긴 이름도 세운다', () => {
		const room = (title: string) => nameRoom(title, [], canvas);
		const name = '난방에너지요구량의합계값을적는다'; // 네모난 글자 열여섯
		expect(standsBeside('auto', name, room('한 줄 제목'))).toBe(true);
		expect(standsBeside('auto', name, room('앞줄\n뒷줄'))).toBe(false);
		expect(standsBeside('auto', name, room('아주 긴 제목이 저절로 두 줄로 접히면 그림이 그만큼 낮아지고 이름이 들 자리도 준다'))).toBe(false);
		expect(standsBeside('auto', `${name}고른값`, room('한 줄 제목'))).toBe(false);
		expect(standsBeside('auto', `${name}고른값`, room(''))).toBe(true);
	});

	it('그래프 위에 놓은 범례는 줄마다 세운 이름의 길이를 줄인다', () => {
		const room = (series: readonly string[]) => nameRoom('제목', series, canvas);
		const wide = '가'.repeat(40); // 표지까지 780px 이라 한 줄에 하나씩 든다
		expect(room(['가', '나'])).toBe(room([]) - 42);
		expect(room([wide, wide, wide])).toBe(room([]) - 42 * 3);
		// 한 줄보다 긴 이름은 저 혼자 여러 줄이 된다. 표지까지 1860px 이고 한 줄은 1080px 이다
		expect(room(['가'.repeat(100), '나'])).toBe(room([]) - 42 * 3);
	});

	it('오른쪽 범례의 폭은 가장 긴 이름을 따르다가 본문의 28% 에서 멈추고, 이름이 없으면 0 이다', () => {
		expect(legendWidth([], canvas)).toBe(0);
		expect(legendWidth(['가', '가나다'], canvas)).toBe(3 * 18 + 36 + 40);
		expect(legendWidth(['가'.repeat(40)], canvas)).toBeCloseTo(1120 * 0.28 + 40, 6);
	});

	it('축 이름의 줄바꿈은 빈칸으로 센다', () => {
		expect(linesOf('가\n나\n다', 340)).toBe(1);
	});

	it('고른 방향은 이름의 길이와 관계없이 따른다', () => {
		expect(standsBeside('above', '켜진 칸 (%)', 340)).toBe(false);
		expect(standsBeside('beside', long, 340)).toBe(true);
	});
});

describe('valueStep', () => {
	it('가장 긴 소수 자리에 맞춰 모든 값을 같은 자리까지 적게 한다', () => {
		const step = valueStep([50, 6.1, 49.85]);
		expect([50, 6.1, 1234.5].map((value) => tickText(value, step))).toEqual(['50.00', '6.10', '1,234.50']);
		expect(tickText(120, valueStep([120, 95]))).toBe('120');
	});

	it('떠돌이 소수 오차는 넷째 자리에서 끊고, 아주 작은 값은 지수 꼴로 적게 한다', () => {
		expect(tickText(0.1 + 0.2, valueStep([0.1 + 0.2]))).toBe('0.3000');
		expect(tickText(3e-9, valueStep([3e-9, 1e-9]))).toBe('3e-9');
	});

	it('넷째 자리에서 끊으면 0 이 되는 작은 값은 제 크기대로 적는다', () => {
		const shown = (...values: number[]) => values.map((value) => tickText(value, valueStep(values)));
		expect(shown(0.00001, 0.00004)).toEqual(['0.00001', '0.00004']);
		expect(shown(0.0012345, 0.5)).toEqual(['0.00123', '0.50000']);
		expect(shown(0.0000123456)).toEqual(['1.235e-5']);
		expect(shown(-0.00002, 0)).toEqual(['-0.00002', '0.00000']);
	});
});
