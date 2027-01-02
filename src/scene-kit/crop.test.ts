import { describe, expect, it } from 'vitest';
import { pictureBorder, pictureView } from './crop.ts';

// 그림의 보이는 부분을 브라우저에 넘길 값. 실제로 그려진 화소는 tests/e2e/picture-crop.spec.ts 가 본다

describe('pictureView', () => {
	it('배율 1에 가운데면 값을 만들지 않아, 자르지 않은 그림은 전과 같은 요소로 그린다', () => {
		expect(pictureView({ zoom: 1, centerX: 0.5, centerY: 0.5 }, 2 / 3)).toBeUndefined();
	});

	it('비율을 모르는 그림에는 값을 만들지 않는다', () => {
		for (const ratio of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(pictureView({ zoom: 2, centerX: 0.5, centerY: 0.5 }, ratio)).toBeUndefined();
		}
	});

	it('틀의 크기를 적지 않으면 그림을 감싼 컨테이너의 크기로 셈한다', () => {
		const crop = { zoom: 2, centerX: 0.3, centerY: 0.5 };
		expect(pictureView(crop, 1.5)).toContain('atan2(var(--ph-width, 100cqw), 100cqh)');
		expect(pictureView(crop, 1.5, '320px', '180px')).toContain('atan2(var(--ph-width, 320px), 180px)');
	});
});

describe('pictureBorder', () => {
	it('같은 네 변을 border-image 로 옮긴다. 주소에 따옴표가 있어도 한 주소다', () => {
		expect(pictureBorder('inset(1% 2% 3% 4%)', 'data:image/svg+xml,<svg a="b"/>'))
			.toBe('url("data:image/svg+xml,<svg a=\\"b\\"/>") 1% 2% 3% 4% fill / 0 stretch');
	});
});
