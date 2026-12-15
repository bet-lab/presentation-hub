import { describe, expect, it } from 'vitest';
import { ByteSize, PartialBody, UnsatisfiableRange, WholeBody } from './byte-range.values.ts';
import { readRange } from './byte-range.wire.ts';
import { InvalidMediaHash, InvalidMediaType, MediaHash, MediaType } from './media-hash.values.ts';

const HEX = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';

const sizeOf = (bytes: number): ByteSize => {
	const size = ByteSize.parse(bytes);
	if (!(size instanceof ByteSize)) throw new Error(`크기가 아니다: ${bytes}`);
	return size;
};

/** 보낼 범위를 [처음, 끝, 크기] 로, 전체는 'whole', 416 은 ['none', 크기] 로 */
const read = (header: string | null, bytes: number): unknown => {
	const body = readRange(header, sizeOf(bytes));
	if (body instanceof WholeBody) return 'whole';
	if (body instanceof PartialBody) return [body.start, body.end, body.size];
	if (body instanceof UnsatisfiableRange) return ['none', body.size];
	const unknown: never = body;
	return unknown;
};

describe('MediaHash', () => {
	it('64자 소문자 16진수만 받고 앞 두 자를 준다', () => {
		const hash = MediaHash.parse(HEX);
		expect(hash instanceof MediaHash && [hash.hex, hash.head]).toEqual([HEX, 'ba']);
		for (const text of [HEX.toUpperCase(), HEX.slice(1), `${HEX}0`, `media:${HEX}`, '', '../x']) {
			expect(MediaHash.parse(text), text).toBeInstanceOf(InvalidMediaHash);
		}
	});

	it('형식 이름은 type/subtype 꼴만 받는다', () => {
		expect(MediaType.parse('video/mp4')).toBeInstanceOf(MediaType);
		for (const text of ['video', 'text/html; charset=utf-8', 'image/png\r\nx: y', 'Image/PNG']) {
			expect(MediaType.parse(text), text).toBeInstanceOf(InvalidMediaType);
		}
	});
});

describe('readRange', () => {
	it('머리가 없으면 전체를 보낸다', () => {
		expect(read(null, 100)).toBe('whole');
	});

	it('범위 하나를 매체의 크기에 맞춘다', () => {
		expect(read('bytes=0-9', 100)).toEqual([0, 9, 100]);
		expect(read('bytes=90-', 100)).toEqual([90, 99, 100]);
		expect(read('bytes=-10', 100)).toEqual([90, 99, 100]);
		// 끝이 파일 밖이면 파일 끝까지, 끝에서 센 길이가 크기보다 크면 전체 범위다
		expect(read('bytes=50-500', 100)).toEqual([50, 99, 100]);
		expect(read('bytes=-500', 100)).toEqual([0, 99, 100]);
		expect(read('Bytes = 1-2', 100)).toEqual([1, 2, 100]);
		// 자릿수가 아주 많은 끝과 길이도 파일에 맞춰 자른다. 아주 큰 처음은 파일 밖이다
		expect(read(`bytes=0-${'9'.repeat(30)}`, 100)).toEqual([0, 99, 100]);
		expect(read(`bytes=-${'9'.repeat(400)}`, 100)).toEqual([0, 99, 100]);
		expect(read(`bytes=${'9'.repeat(30)}-`, 100)).toEqual(['none', 100]);
	});

	it('파일 안에서 시작하는 범위가 없으면 416 이다', () => {
		expect(read('bytes=100-', 100)).toEqual(['none', 100]);
		expect(read('bytes=-0', 100)).toEqual(['none', 100]);
		expect(read('bytes=0-', 0)).toEqual(['none', 0]);
		expect(read('bytes=-5', 0)).toEqual(['none', 0]);
	});

	it('읽지 못하는 머리와 범위 여럿은 무시한다', () => {
		for (const header of ['bytes=9-3', 'items=0-1', 'bytes=0-1,4-5', 'bytes=-', 'bytes=a-b']) {
			expect(read(header, 100), header).toBe('whole');
		}
	});
});
