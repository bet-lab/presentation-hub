/** 사람이 보탠 측정값만 자동 재측정을 이기고, 없어지거나 재정렬된 항목도 구분한다. */
import { expect, it } from 'vitest';
import { carryManual } from './manual.wire.ts';

/** 기계가 재는 값과 직접 적은 값의 출처를 바꾸어 같은 형식의 입력을 만든다. */
function value(number: number, source: 'manual' | 'pdf' = 'pdf') {
	return { value: number, source, spread: 0 };
}

it('같은 역할끼리 순서대로 연결하며 사라진 자동값은 되살리지 않는다', () => {
	const old = {
		type: [{ role: 'title', size: value(41, 'manual') }, { role: 'body', size: value(19) },
			{ role: 'body', size: value(23, 'manual') }, { role: 'footnote', size: value(12) }],
		layout: { columns: { count: value(2), gap: value(40, 'manual') } }
	};
	const updated = { type: [{ role: 'body', size: value(18) }, { role: 'body', size: value(22) }] };
	expect(carryManual(old, updated)).toEqual({
		type: [updated.type[0], old.type[2], old.type[0]], layout: old.layout
	});
});

it('새 차트에서 사라진 눈금 서체는 버려도 직접 적은 축 두께와 그 축의 색은 남긴다', () => {
	const width = value(2, 'manual');
	const old = { chart: { axis: { width, color: { value: '#123456', spread: 0, source: 'pdf' } },
		tickFont: { value: 'Serif', spread: 0, source: 'pdf' } } };
	expect(carryManual(old, {})).toEqual({ chart: { axis: old.chart.axis } });
});

it('자동 계열이 줄어도 사람이 정한 세 번째 선 색을 두 번째로 당기지 않는다', () => {
	const previous = ['#113355', '#331144', '#ff8800', '#ffff00'].map((color, i) =>
		({ value: color, spread: 0, source: i === 2 ? 'manual' : 'pdf' }));
	const current = [{ value: '#554433', spread: 0, source: 'pdf' }];
	expect(carryManual({ chart: { lines: previous } }, { chart: { lines: current } }))
		.toEqual({ chart: { lines: [current[0], previous[1], previous[2]] } });
});

it('임의 크기와 출처에서 수동 수정은 보존하고 동일 입력으로 반복해도 결과는 같다', () => {
	let seed = 92413;
	for (let round = 0; round < 100; round++) {
		const before = Array.from({ length: round }, (_, i) => {
			seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
			return { role: 'body', size: value(i + 1, seed > 2 ** 31 ? 'manual' : 'pdf') };
		});
		const next = before.map(({ role }) => ({ role, size: value(300) }));
		const result = carryManual(before, next);
		expect(result).toEqual(before.map((row, i) => row.size.source === 'manual' ? row : next[i]));
		expect(carryManual(result, next)).toEqual(result);
	}
});
