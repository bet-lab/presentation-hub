import { describe, expect, it } from 'vitest';
import type { FieldJson } from './ports.ts';
import {
	cropFields, cropOf, dragCorner, isCropped, moveBy, reframe, resetCrop, sameShape, visiblePart, withCrop, zoomTo, type Crop
} from './picture-crop.client.ts';

const number = (min: number, max: number): FieldJson => ({ kind: 'number', label: '', description: null, min, max, step: null, unit: null });
const fields = (fits: string[]): Record<string, FieldJson> => ({
	image: { kind: 'media', label: '그림', description: null, pixels: false },
	caption: { kind: 'text', label: '그림 설명', description: null },
	fit: { kind: 'select', label: '그림 맞춤', description: null, options: fits },
	zoom: number(1, 8), centerX: number(0, 1), centerY: number(0, 1)
});
const crop = (more: Partial<Crop> = {}): Crop => ({ fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5, ...more });
/** 세로 사진(2:3)과 가로 틀(16:9) */
const TALL = 2 / 3, WIDE = 16 / 9;

describe('자를 수 있는 칸', () => {
	it('그림과 구도 칸을 모두 가진 묶음에서만 찾고, 처음 맞춤은 첫 선택지다', () => {
		expect(cropFields(fields(['fill', 'whole']))).toEqual({ media: 'image', words: 'caption', first: 'fill', most: 8 });
		expect(cropFields(fields(['whole', 'fill']))?.first).toBe('whole');
		for (const missing of ['image', 'fit', 'zoom', 'centerX', 'centerY']) {
			const rest = Object.entries(fields(['fill', 'whole'])).filter(([key]) => key !== missing);
			expect(cropFields(Object.fromEntries(rest)), missing).toBeNull();
		}
		expect(cropFields(fields(['whole']))).toBeNull();
	});
	it('값을 읽고 그 네 값만 바꿔 적는다', () => {
		const item = { image: 'media:a', caption: '설명', fit: 'fill', zoom: 2, centerX: 0.3, centerY: 0.7 };
		expect(cropOf(item)).toEqual(crop({ zoom: 2, centerX: 0.3, centerY: 0.7 }));
		expect(cropOf({ ...item, zoom: '2' })).toBeNull();
		expect(withCrop(item, crop())).toEqual({ ...item, ...crop() });
	});
});

describe('비율이 같은 그림', () => {
	const same = (a: [number, number], b: [number, number]) => {
		const [one, two] = [a, b].map(([w, h]) => ({ w, h, own: true }));
		expect(sameShape(two, one)).toBe(sameShape(one, two));
		return sameShape(one, two);
	};
	it('크기만 바꾼 사본은 변을 정수로 맞추느라 생긴 반 px 까지의 차이를 같다고 본다', () => {
		expect(same([600, 900], [300, 450])).toBe(true);
		expect(same([1920, 1279], [1000, 666])).toBe(true);
		expect(same([4000, 1000], [333, 83])).toBe(true);
	});
	it('한 변이 1px 이라도 다르면 비율의 차이가 작아도 다르다', () => {
		expect(same([600, 900], [604, 900])).toBe(false);
		expect(same([600, 900], [600, 901])).toBe(false);
		expect(same([600, 900], [900, 600])).toBe(false);
	});
});

describe('보이는 부분', () => {
	it('배율 1에서는 틀을 채우는 가장 넓은 부분이고, 중심이 끝에 가까우면 그림 안에서 멈춘다', () => {
		const h = TALL / WIDE;
		expect(visiblePart(crop(), TALL, WIDE)).toEqual({ x: 0, y: (1 - h) / 2, w: 1, h });
		expect(visiblePart(crop({ centerY: 0 }), TALL, WIDE)).toMatchObject({ y: 0 });
		expect(visiblePart(crop({ centerY: 1 }), TALL, WIDE).y).toBeCloseTo(1 - h);
	});
	it('전체 보이기는 그림 전체다', () => {
		expect(visiblePart(crop({ fit: 'whole', zoom: 3, centerX: 0.1 }), TALL, WIDE)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
	});
});

describe('구도 바꾸기', () => {
	it('옮기면 채우기가 되고, 넘치지 않는 방향과 끝에서는 더 가지 않는다', () => {
		const moved = moveBy(crop({ fit: 'whole' }), 0.2, -0.1, TALL, WIDE);
		expect(moved).toEqual(crop({ centerY: 0.4 }));
		const edge = moveBy(moved, 0, -5, TALL, WIDE);
		expect(edge.centerY).toBeCloseTo(TALL / WIDE / 2, 3);
		// 끝을 넘겨 끈 만큼을 되짚지 않고 바로 돌아온다
		expect(moveBy(edge, 0, 0.1, TALL, WIDE).centerY).toBeCloseTo(edge.centerY + 0.1, 3);
	});
	it('배율은 1과 가장 큰 값 사이이고, 줄이면 중심이 그림 안으로 돌아온다', () => {
		const corner = moveBy(zoomTo(crop(), 4, 8, TALL, WIDE), 1, 1, TALL, WIDE);
		expect(corner.centerX).toBeCloseTo(1 - 1 / 8, 3);
		expect(zoomTo(corner, 0.2, 8, TALL, WIDE)).toMatchObject({ zoom: 1, centerX: 0.5 });
		expect(zoomTo(crop(), 99, 8, TALL, WIDE).zoom).toBe(8);
	});
	it('모서리를 끌면 맞은편 모서리가 제자리에 있고 비율이 지켜진다', () => {
		const start = zoomTo(crop(), 2, 8, TALL, WIDE);
		const before = visiblePart(start, TALL, WIDE);
		for (const [u, v] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
			const after = visiblePart(dragCorner(start, [u, v], u * -0.1, 0, 8, TALL, WIDE), TALL, WIDE);
			expect(after.w).toBeLessThan(before.w);
			expect(after.w / after.h).toBeCloseTo(before.w / before.h, 3);
			expect(u > 0 ? after.x : after.x + after.w).toBeCloseTo(u > 0 ? before.x : before.x + before.w, 3);
			expect(v > 0 ? after.y : after.y + after.h).toBeCloseTo(v > 0 ? before.y : before.y + before.h, 3);
		}
	});
	it('모서리를 그림 밖까지 끌어도 보이는 부분은 그림 안이다', () => {
		const start = moveBy(zoomTo(crop(), 3, 8, TALL, WIDE), 0.1, 0.1, TALL, WIDE);
		const { x, y, w, h } = visiblePart(dragCorner(start, [1, 1], 9, 9, 8, TALL, WIDE), TALL, WIDE);
		expect([x >= 0, y >= 0, x + w <= 1.0001, y + h <= 1.0001]).toEqual([true, true, true, true]);
	});
	it('원래대로는 장면의 처음 맞춤에 배율 1과 가운데다', () => {
		expect(resetCrop('whole')).toEqual(crop({ fit: 'whole' }));
	});
});

describe('그림을 바꿀 때', () => {
	it('채우기에서 구도를 정한 그림만 잘린 그림이다', () => {
		expect(isCropped(crop())).toBe(false);
		expect(isCropped(crop({ zoom: 1.5 }))).toBe(true);
		expect(isCropped(crop({ centerY: 0.2 }))).toBe(true);
		expect(isCropped(crop({ fit: 'whole', zoom: 1.5 }))).toBe(false);
	});
	it('비율이 다른 그림에 앞 구도를 쓰면 중심을 새 그림 안으로 맞춘다', () => {
		expect(reframe(crop({ centerY: 0.2 }), 3, WIDE).centerY).toBe(0.5);
	});
});
