// 이징과 이동 중의 진행도. 곡선의 견본 값은 계약 시험(tests/contract/easing.test.ts)이 scene-kit 과 함께 본다.
import { describe, expect, it } from 'vitest';
import { ease, expandDeck, moveProgress, type TimelineJson } from './index.ts';

const timeline = (): TimelineJson => {
	const result = expandDeck(
		{
			v: 1,
			id: 'sample',
			title: '덱',
			canvas: { w: 1280, h: 720 },
			theme: 'default',
			segments: [
				{
					id: 'path',
					scene: 'steps-path',
					sceneVersion: 1,
					seed: 1,
					props: {},
					range: [0.2, 1],
					beats: [{ at: 0.6, ease: 'linear' }, { at: 1 }]
				},
				{ id: 'next', scene: 'steps-path', sceneVersion: 1, seed: 1, props: {}, range: [0.3, 1], beats: [], enter: { kind: 'fade' } }
			]
		},
		{ scenes: [] }
	);
	if ('errors' in result) throw new Error(JSON.stringify(result.errors));
	return result;
};

describe('moveProgress', () => {
	it('moveProgress 는 t=0 에서 앞 자리, t=1 에서 to 자리의 진행도다', () => {
		const t = timeline();
		expect([moveProgress(t, 1, 0), moveProgress(t, 1, 1)]).toEqual([0.2, 0.6]);
		expect([moveProgress(t, 2, 0), moveProgress(t, 2, 1)]).toEqual([0.6, 1]);
	});

	it('그 사이는 to 자리의 이징으로 옮기고, t 는 0 과 1 사이로 자른다', () => {
		const t = timeline();
		expect(moveProgress(t, 1, 0.25)).toBeCloseTo(0.3, 12);
		// ease-in-out 은 가운데에서 절반이다
		expect(moveProgress(t, 2, 0.5)).toBeCloseTo(0.8, 12);
		expect([moveProgress(t, 1, -2), moveProgress(t, 1, 3)]).toEqual([0.2, 0.6]);
	});

	it('구간의 첫 자리(전환으로 들어오는 자리)는 t 와 상관없이 그 자리의 진행도다', () => {
		const t = timeline();
		expect([moveProgress(t, 0, 0.5), moveProgress(t, 3, 0), moveProgress(t, 3, 1)]).toEqual([0.2, 0.3, 0.3]);
	});

	it('없는 자리 번호와 NaN 은 부르는 쪽의 결함이라 던진다', () => {
		const t = timeline();
		expect(() => moveProgress(t, 4, 0)).toThrow(RangeError);
		expect(() => moveProgress(t, -1, 0)).toThrow(RangeError);
		expect(() => moveProgress(t, 1.5, 0)).toThrow(RangeError);
		expect(() => moveProgress(t, 1, Number.NaN)).toThrow(RangeError);
	});
});

describe('ease', () => {
	it('모르는 이름은 ease-in-out 으로 그린다', () => {
		for (const t of [0.1, 0.3, 0.5, 0.9]) {
			expect(ease('springy', t)).toBe(ease('ease-in-out', t));
			expect(ease('', t)).toBe(ease('ease-in-out', t));
		}
	});

	it('t 는 0 과 1 사이로 자른다', () => {
		expect([ease('ease', -1), ease('ease', 2), ease('linear', 0.25)]).toEqual([0, 1, 0.25]);
	});
});
