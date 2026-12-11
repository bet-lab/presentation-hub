import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { classify } from '../helpers/color.ts';
import { sampleColor } from '../helpers/png.ts';

describe('classify', () => {
	it.each([
		[[250, 10, 10], 'red'],
		[[20, 240, 30], 'green'],
		[[255, 0, 255], 'magenta'],
		[[120, 120, 120], 'other']
	] as const)('%j is %s', (rgb, name) => {
		expect(classify(rgb)).toBe(name);
	});

	it.each([
		[[0, 0, 255], 'blue'],
		[[0, 255, 255], 'cyan'],
		// 150 이상이 켜짐, 100 이하가 꺼짐. 그 사이는 어느 쪽도 아니다.
		[[150, 100, 100], 'red'],
		[[149, 0, 0], 'other'],
		[[255, 101, 0], 'other'],
		[[255, 255, 255], 'other'],
		[[0, 0, 0], 'other']
	] as const)('%j is %s at the thresholds', (rgb, name) => {
		expect(classify(rgb)).toBe(name);
	});
});

describe('sampleColor', () => {
	// 왼쪽 반은 빨강, 오른쪽 반은 파랑인 20×10 그림. 왼쪽 반의 한 점만 초록이다.
	function png(): Buffer {
		const img = new PNG({ width: 20, height: 10 });
		for (let y = 0; y < 10; y++)
			for (let x = 0; x < 20; x++) {
				const i = (y * 20 + x) * 4;
				const rgb = x < 10 ? [255, 0, 0] : [0, 0, 255];
				img.data.set([...rgb, 255], i);
			}
		img.data.set([0, 255, 0, 255], (5 * 20 + 5) * 4);
		return PNG.sync.write(img);
	}

	it('classifies the per-channel median of the points inside the rectangle', () => {
		expect(sampleColor(png(), { x: 0, y: 0, w: 10, h: 10 })).toBe('red');
		expect(sampleColor(png(), { x: 10, y: 0, w: 10, h: 10 })).toBe('blue');
	});
});
