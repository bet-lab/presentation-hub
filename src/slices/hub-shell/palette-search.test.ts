import { describe, expect, it } from 'vitest';
import { paletteScore } from './palette-search.values.ts';

/** 부품이 넘기는 차례(값, 찾는 말, 이름과 그 밖의 말)로 잰다 */
const scene = (words: string, name = '두 안 비교', id = 'comparison') => paletteScore(`scene ${id}`, words, [name, id]);

describe('팔레트에서 찾기', () => {
	it('이름으로도 id로도 찾고, 낱말의 차례와 띄어쓰기가 달라도 찾는다', () => {
		for (const words of ['두 안 비교', '비교 두', '비교 안', '두안비교', 'comparison', '비교 comp', '  비교  ']) {
			expect(scene(words), words).toBeGreaterThan(0);
		}
		expect(scene('two column', '두 단', 'two-column')).toBeGreaterThan(0);
		expect(scene('twocolumn', '두 단', 'two-column')).toBeGreaterThan(0);
	});

	it('낱말 하나라도 없으면 맞지 않고, 글자가 흩어져 있는 것은 맞는 것으로 치지 않는다', () => {
		expect(scene('비교 표')).toBe(0);
		expect(scene('cmprsn')).toBe(0);
		expect(scene('-')).toBe(0);
	});

	it('이름이 같은 것, 이름의 앞, 이름의 낱말 앞, 이름의 속, id 차례로 앞선다', () => {
		const scores = [
			scene('비교', '비교', 'a'), scene('비교', '비교 둘', 'b'), scene('비교', '두 안 비교', 'c'), scene('비교', '두비교', 'd'), scene('비교', '표', '비교')
		];
		expect(scores).toEqual(scores.toSorted((a, b) => b - a));
		expect(new Set(scores).size).toBe(scores.length);
	});

	it('자모로 풀린 한글과 대문자도 같은 말로 본다', () => {
		expect(scene('비교'.normalize('NFD'))).toBeGreaterThan(0);
		expect(scene('비교', '비교'.normalize('NFD'))).toBeGreaterThan(0);
		expect(scene('COMPARISON')).toBeGreaterThan(0);
	});

	it('이름을 따로 주지 않은 줄은 값의 첫 낱말(묶음)을 뺀 나머지로 찾는다', () => {
		expect(paletteScore('edit undo', 'undo')).toBeGreaterThan(0);
		expect(paletteScore('edit undo', 'edit')).toBe(0);
	});
});
