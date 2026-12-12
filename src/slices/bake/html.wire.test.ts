import { describe, expect, it } from 'vitest';
import { BakeOrder, RequestInvalid } from './bake.model.ts';
import { readBakeRequest, type BakeRequestJson } from './html.wire.ts';

// 굽기 요청의 data 는 ph-data 에 그대로 실린다. JSON 으로 쓰고 다시 읽은 값이 원래와 같아야 받는다.

const POSIX = { isAbsolute: (path: string): boolean => path.startsWith('/') };

const request = (data: unknown): BakeRequestJson => ({
	entry: '/hub/shell.ts',
	sceneIds: ['sample-card'],
	mode: 'inline',
	inlineVideo: 'data',
	media: [],
	data,
	outDir: '/out/baked'
});

const badFields = (data: unknown): string[] => {
	const order = readBakeRequest(request(data), POSIX);
	return order instanceof RequestInvalid ? order.fields.map((field) => field.name) : [];
};

describe('readBakeRequest 의 data', () => {
	it('-0 과 빈 칸이 있는 배열은 JSON 을 거치면 값이 달라지므로 request-invalid 이다(D02)', () => {
		const holes: number[] = [];
		holes[0] = 1;
		holes[2] = 3;
		expect(JSON.parse(JSON.stringify({ negzero: -0, holes }))).toEqual({ negzero: 0, holes: [1, null, 3] });
		for (const data of [{ negzero: -0 }, -0, [0, -0], { holes }, [[1], holes], { deep: { list: [holes] } }]) {
			expect(badFields(data), JSON.stringify(data)).toEqual(['data']);
		}
	});

	it('0, null 이 든 배열, 빈 배열, 빈 객체는 받는다', () => {
		for (const data of [{ zero: 0 }, 0, [1, null, 3], [], {}, { s: '</script', n: 1.5, b: false }]) {
			expect(readBakeRequest(request(data), POSIX), JSON.stringify(data)).toBeInstanceOf(BakeOrder);
		}
	});
});
