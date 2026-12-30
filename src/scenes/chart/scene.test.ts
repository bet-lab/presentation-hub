import { describe, expect, it } from 'vitest';
import chart from './scene.ts';

// 앞 버전으로 만든 구간을 지금 칸으로 옮기는 일. 옮긴 뒤에도 만들 때의 화면이 그대로여야 한다.

const first = { title: '측정값', form: 'bar', categories: ['봄'], series: [], values: [[13]] };
const second = { ...first, showValues: true, focus: 1, xName: '계절', yName: '온도', unit: '°C' };

describe('chart 의 migrate', () => {
	it('버전 1 구간은 값 표시와 축 이름 없이 옮긴다', () => {
		expect(chart.migrate?.(first, 1)).toEqual({ ...first, showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'above', legendPlace: 'top' });
	});

	it('버전 2 구간은 적은 값을 지키고 세로축 이름을 축 위에 둔다', () => {
		expect(chart.migrate?.(second, 2)).toEqual({ ...second, yNamePlace: 'above', legendPlace: 'top' });
	});

	it('버전 3 구간은 세로축 이름의 자리를 지키고 범례를 그래프 위에 둔다', () => {
		const third = { ...second, yNamePlace: 'auto' };
		expect(chart.migrate?.(third, 3)).toEqual({ ...third, legendPlace: 'top' });
	});
});
