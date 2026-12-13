import { describe, expect, it } from 'vitest';
import { matchVideoColor, type Rgb } from '../helpers/color.ts';

// 오프라인 시험이 영상 프레임의 색을 가르는 기준. 정상 프레임은 그리는 경로가 달라도 제 색으로 가르고,
// 흐려지거나 다른 색이 섞인 프레임은 어느 경로의 색으로도 가르지 않는다.

describe('영상 색 가르기', () => {
	it('GPU 합성으로 그린 0·1·2 초의 색을 제 이름으로 가른다', () => {
		expect(matchVideoColor([247, 36, 0]).color).toBe('red');
		expect(matchVideoColor([63, 251, 0]).color).toBe('green');
		expect(matchVideoColor([26, 35, 255]).color).toBe('blue');
	});

	it('디코드한 값 그대로 그린 0·1·2 초의 색(Chrome 의 소프트웨어 합성, ffmpeg 디코드)도 제 이름으로 가른다', () => {
		const cases: [Rgb, string][] = [
			[[254, 0, 0], 'red'],
			[[0, 255, 2], 'green'],
			[[0, 255, 1], 'green'],
			[[0, 0, 253], 'blue'],
			[[0, 0, 255], 'blue']
		];
		for (const [rgb, color] of cases) expect(matchVideoColor(rgb).color, rgb.join(', ')).toBe(color);
	});

	it('불투명도 0.7 의 파랑, 탁해진 자홍, 파랑과 초록이 섞인 색은 other 다', () => {
		for (const rgb of [
			[18, 24, 179],
			[160, 0, 160],
			[0, 80, 175]
		] as const) {
			expect(matchVideoColor(rgb).color, rgb.join(', ')).toBe('other');
		}
	});
});
