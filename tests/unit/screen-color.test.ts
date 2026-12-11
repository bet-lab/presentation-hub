import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { displayP3ToSrgb, sampleScreenColor } from '../safari/screen-color.ts';

// 한 색으로 칠한 4×4 PNG. cicp 가 있으면 IHDR 뒤에 cICP 덩어리(원색, 전달 함수, 0, 1)를 넣는다.
function solid(rgb: [number, number, number], cicp?: [number, number]): Buffer {
	const png = new PNG({ width: 4, height: 4 });
	for (let i = 0; i < 16; i++) png.data.set([...rgb, 255], i * 4);
	const plain = PNG.sync.write(png);
	if (!cicp) return plain;
	const body = Buffer.from([cicp[0], cicp[1], 0, 1]);
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length, 0);
	head.write('cICP', 4, 'latin1');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
	// 서명(8) + IHDR(4+4+13+4) 뒤
	const at = 8 + 25;
	return Buffer.concat([plain.subarray(0, at), head, body, crc, plain.subarray(at)]);
}

function crc32(buf: Buffer): number {
	let c = ~0;
	for (const byte of buf) {
		c ^= byte;
		for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
	}
	return ~c >>> 0;
}

const RECT = { x: 0, y: 0, w: 4, h: 4 };

describe('displayP3ToSrgb', () => {
	// sRGB 의 원색을 Display P3 로 옮긴 값(Safari 캡처에서 잰 값과 같다)은 다시 그 원색이 된다
	it.each([
		[[234, 51, 35], [255, 0, 0]],
		[[117, 251, 76], [0, 255, 0]],
		[[0, 0, 245], [0, 0, 255]],
		[[117, 251, 253], [0, 255, 255]],
		[[234, 51, 247], [255, 0, 255]]
	] as const)('%j → %j', (p3, srgb) => {
		const out = displayP3ToSrgb(p3);
		out.forEach((c, i) => expect(Math.abs(c - srgb[i]!)).toBeLessThanOrEqual(4));
	});
});

describe('sampleScreenColor', () => {
	it('Display P3 로 적힌 캡처(cICP 12/13)를 sRGB 로 옮겨 가른다', () => {
		// P3 로 옮긴 초록과 청록은 빨강 채널이 100 을 넘어 그대로는 어느 색도 아니다
		expect(sampleScreenColor(solid([117, 251, 76], [12, 13]), RECT)).toBe('green');
		expect(sampleScreenColor(solid([117, 251, 253], [12, 13]), RECT)).toBe('cyan');
	});

	it('sRGB 로 적힌 캡처(cICP 1/13)와 색 공간을 적지 않은 캡처는 그대로 가른다', () => {
		expect(sampleScreenColor(solid([0, 255, 0], [1, 13]), RECT)).toBe('green');
		expect(sampleScreenColor(solid([0, 255, 0]), RECT)).toBe('green');
		expect(sampleScreenColor(solid([117, 251, 76]), RECT)).toBe('other');
	});

	it('모르는 색 공간이면 짐작하지 않고 던진다', () => {
		expect(() => sampleScreenColor(solid([0, 255, 0], [9, 16]), RECT)).toThrow(/색 공간/);
	});
});
