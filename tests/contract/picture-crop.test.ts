// 그림의 보이는 부분은 장면(scene-kit 의 pictureView)과 자르기 창(deck-editing 의 visiblePart)이 따로 셈한다. 장면은 틀의 크기를 CSS 에
// 맡기고 창은 수로 셈하므로, CSS 식에 틀의 크기를 넣어 풀어서 같은 부분인지 본다.
import { describe, expect, it } from 'vitest';
import { pictureBorder, pictureView } from '../../src/scene-kit/core.ts';
import { cropBorder, visiblePart } from '../../src/slices/deck-editing/picture-crop.client.ts';

/** `inset(위 오른쪽 아래 왼쪽)` 을 푼다. 식에는 min, clamp, tan(atan2) 와 사칙연산만 있다 */
function solve(view: string, width: number, height: number): number[] {
	const js = view.replace(/^inset\((.*)\)$/, '$1').replace(/var\(--ph-width, 100cqw\)/g, String(width)).replace(/100cqh/g, String(height))
		.replace(/ \* 100%/g, '').split(/ (?=calc\()/);
	const clamp = (min: number, value: number, max: number): number => Math.max(min, Math.min(value, max));
	return js.map((part) => Number(new Function('min', 'clamp', 'tan', 'atan2', 'calc', `return ${part}`)(Math.min, clamp, Math.tan, Math.atan2, Number)));
}

describe('자르기 창과 장면이 보이는 부분', () => {
	const crops = [[1, 0.2, 0.9], [1.7, 0.2, 0.3], [2.5, 0, 1], [8, 0.99, 0.01], [3, 0.5, 0.5]] as const;
	const frames = [[1280, 640], [1280, 720], [300, 700], [500, 500]] as const;
	it.each([2 / 3, 1, 16 / 9, 4])('그림의 비율이 %s 일 때 같다', (picture) => {
		for (const [zoom, centerX, centerY] of crops) for (const [width, height] of frames) {
			const crop = { zoom, centerX, centerY };
			const { x, y, w, h } = visiblePart({ fit: 'fill', ...crop }, picture, width / height);
			const drawn = solve(pictureView(crop, picture) ?? '', width, height);
			[y, 1 - x - w, 1 - y - h, x].forEach((side, i) => expect(drawn[i]).toBeCloseTo(side, 9));
		}
	});
	it('고유 크기가 없는 그림의 border-image 값도 같다', () => {
		const url = `data:image/svg+xml,<svg viewBox="0 0 2 3"/>`;
		expect(cropBorder('inset(1% 2% 3% 4%)', url)).toBe(pictureBorder('inset(1% 2% 3% 4%)', url));
		expect(cropBorder('inset(1% 2% 3% 4%)', '/a')).toBe('url("/a") 1% 2% 3% 4% fill / 0 stretch');
	});
});
