import { deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
	TEXTURE_LIMIT,
	VIDEO_LIMIT,
	classifyScreen,
	displayP3ToSrgb,
	iccToSrgb,
	sampleScreenColor
} from '../safari/screen-color.ts';

// 한 색으로 칠한 4×4 PNG. cicp 가 있으면 IHDR 뒤에 cICP 덩어리(원색, 전달 함수, 0, 1)를, icc 가 있으면 iCCP 덩어리를 넣는다.
function solid(rgb: [number, number, number], cicp?: [number, number], icc?: Buffer): Buffer {
	const png = new PNG({ width: 4, height: 4 });
	for (let i = 0; i < 16; i++) png.data.set([...rgb, 255], i * 4);
	const plain = PNG.sync.write(png);
	const extra: Buffer[] = [];
	if (cicp) extra.push(chunk('cICP', Buffer.from([cicp[0], cicp[1], 0, 1])));
	if (icc) extra.push(chunk('iCCP', Buffer.concat([Buffer.from('ICC Profile\0\0', 'latin1'), deflateSync(icc)])));
	// 서명(8) + IHDR(4+4+13+4) 뒤
	const at = 8 + 25;
	return Buffer.concat([plain.subarray(0, at), ...extra, plain.subarray(at)]);
}

function chunk(type: string, body: Buffer): Buffer {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length, 0);
	head.write(type, 4, 'latin1');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
	return Buffer.concat([head, body, crc]);
}

// 행렬·곡선 꼴의 RGB 화면 ICC 프로필(v2). colorants 는 D50 으로 맞춘 원색의 XYZ, curve 는 세 채널에 같이 쓰는 곡선 태그다.
function iccProfile(colorants: readonly (readonly [number, number, number])[], curve: Buffer, space = 'RGB '): Buffer {
	const s15 = (v: number) => {
		const b = Buffer.alloc(4);
		b.writeInt32BE(Math.round(v * 65536), 0);
		return b;
	};
	const xyz = (c: readonly [number, number, number]) => Buffer.concat([Buffer.from('XYZ \0\0\0\0', 'latin1'), ...c.map(s15)]);
	const tags: [string, Buffer][] = [
		['rXYZ', xyz(colorants[0]!)],
		['gXYZ', xyz(colorants[1]!)],
		['bXYZ', xyz(colorants[2]!)],
		['rTRC', curve],
		['gTRC', curve],
		['bTRC', curve]
	];
	const table = Buffer.alloc(4 + tags.length * 12);
	table.writeUInt32BE(tags.length, 0);
	let offset = 128 + table.length;
	const data: Buffer[] = [];
	tags.forEach(([sig, body], i) => {
		table.write(sig, 4 + i * 12, 'latin1');
		table.writeUInt32BE(offset, 8 + i * 12);
		table.writeUInt32BE(body.length, 12 + i * 12);
		const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
		data.push(padded);
		offset += padded.length;
	});
	const header = Buffer.alloc(128);
	header.writeUInt32BE(offset, 0);
	header[8] = 2;
	header[9] = 0x10;
	header.write('mntr', 12, 'latin1');
	header.write(space, 16, 'latin1');
	header.write('XYZ ', 20, 'latin1');
	header.write('acsp', 36, 'latin1');
	return Buffer.concat([header, table, ...data]);
}

// sRGB 곡선(para 꼴 3: g, a, b, c, d)
const SRGB_PARA = (() => {
	const head = Buffer.from('para\0\0\0\0\0\x03\0\0', 'latin1');
	const params = [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045].map((v) => {
		const b = Buffer.alloc(4);
		b.writeInt32BE(Math.round(v * 65536), 0);
		return b;
	});
	return Buffer.concat([head, ...params]);
})();

// 감마 2.2 곡선(curv, 값 하나)과, 같은 곡선을 1024 칸 표로 적은 것
const GAMMA_22 = Buffer.from([...Buffer.from('curv\0\0\0\0', 'latin1'), 0, 0, 0, 1, 2, 51]);
const GAMMA_22_TABLE = (() => {
	const n = 1024;
	const body = Buffer.alloc(12 + n * 2);
	body.write('curv', 0, 'latin1');
	body.writeUInt32BE(n, 8);
	for (let i = 0; i < n; i++) body.writeUInt16BE(Math.round((i / (n - 1)) ** 2.2 * 65535), 12 + i * 2);
	return body;
})();

// D50 으로 맞춘 원색(Display P3, sRGB)
const P3_D50 = [
	[0.5151, 0.2412, -0.0011],
	[0.2919, 0.6922, 0.0419],
	[0.1572, 0.0666, 0.7841]
] as const;
const SRGB_D50 = [
	[0.4361, 0.2225, 0.0139],
	[0.3851, 0.7169, 0.0971],
	[0.1431, 0.0606, 0.7141]
] as const;

// sRGB 원색을 Display P3 로 옮긴 8비트 값(Safari 캡처에서 잰 값)
const P3_OF_SRGB = [
	[[234, 51, 35], [255, 0, 0]],
	[[117, 251, 76], [0, 255, 0]],
	[[0, 0, 245], [0, 0, 255]],
	[[117, 251, 253], [0, 255, 255]],
	[[234, 51, 247], [255, 0, 255]]
] as const;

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
	it.each(P3_OF_SRGB)('%j → %j', (p3, srgb) => {
		const out = displayP3ToSrgb(p3);
		out.forEach((c, i) => expect(Math.abs(c - srgb[i]!)).toBeLessThanOrEqual(4));
	});
});

describe('iccToSrgb', () => {
	// Display P3 와 같은 ICC 프로필(원색 + sRGB 곡선)은 cICP 의 Display P3 와 같은 값을 낸다
	it.each(P3_OF_SRGB)('Display P3 프로필: %j → %j', (p3, srgb) => {
		const out = iccToSrgb(iccProfile(P3_D50, SRGB_PARA))(p3);
		out.forEach((c, i) => expect(Math.abs(c - srgb[i]!)).toBeLessThanOrEqual(4));
	});

	it('sRGB 원색 프로필은 값을 거의 그대로 둔다(곡선이 값 하나의 감마든 표든)', () => {
		for (const curve of [SRGB_PARA, GAMMA_22, GAMMA_22_TABLE]) {
			const convert = iccToSrgb(iccProfile(SRGB_D50, curve));
			for (const rgb of [
				[255, 0, 0],
				[0, 255, 0],
				[0, 0, 255],
				[255, 255, 255]
			] as const)
				convert(rgb).forEach((c, i) => expect(Math.abs(c - rgb[i]!)).toBeLessThanOrEqual(4));
		}
	});

	it('행렬·곡선 꼴의 RGB 프로필이 아니면 짐작하지 않고 던진다', () => {
		expect(() => iccToSrgb(iccProfile(P3_D50, SRGB_PARA, 'CMYK'))).toThrow(/ICC/);
		expect(() => iccToSrgb(Buffer.alloc(64))).toThrow(/ICC/);
	});
});

describe('sampleScreenColor', () => {
	it('Display P3 로 적힌 캡처(cICP 12/13)를 sRGB 로 옮겨 가른다', () => {
		// P3 로 옮긴 초록과 청록은 빨강 채널이 영상 기준(80)보다 멀어 그대로는 어느 색도 아니다
		expect(sampleScreenColor(solid([117, 251, 76], [12, 13]), RECT, VIDEO_LIMIT)).toBe('green');
		expect(sampleScreenColor(solid([117, 251, 253], [12, 13]), RECT, VIDEO_LIMIT)).toBe('cyan');
	});

	it('sRGB 로 적힌 캡처(cICP 1/13)와 색 공간을 적지 않은 캡처는 그대로 가른다', () => {
		expect(sampleScreenColor(solid([0, 255, 0], [1, 13]), RECT, VIDEO_LIMIT)).toBe('green');
		expect(sampleScreenColor(solid([0, 255, 0]), RECT, VIDEO_LIMIT)).toBe('green');
		expect(sampleScreenColor(solid([117, 251, 76]), RECT, VIDEO_LIMIT)).toBe('other');
	});

	it('cICP 없이 ICC 프로필만 단 캡처(외부 화면)는 그 프로필로 sRGB 로 옮겨 가른다', () => {
		const p3 = iccProfile(P3_D50, SRGB_PARA);
		expect(sampleScreenColor(solid([117, 251, 76], undefined, p3), RECT, VIDEO_LIMIT)).toBe('green');
		expect(sampleScreenColor(solid([234, 51, 247], undefined, p3), RECT, VIDEO_LIMIT)).toBe('magenta');
	});

	it('cICP 와 ICC 프로필이 함께 있으면 cICP 를 따른다', () => {
		const srgbIcc = iccProfile(SRGB_D50, SRGB_PARA);
		expect(sampleScreenColor(solid([117, 251, 76], [12, 13], srgbIcc), RECT, VIDEO_LIMIT)).toBe('green');
	});

	it('모르는 색 공간이면 짐작하지 않고 던진다', () => {
		expect(() => sampleScreenColor(solid([0, 255, 0], [9, 16]), RECT, VIDEO_LIMIT)).toThrow(/색 공간/);
		expect(() => sampleScreenColor(solid([0, 255, 0], undefined, iccProfile(P3_D50, SRGB_PARA, 'GRAY')), RECT, VIDEO_LIMIT)).toThrow(/ICC/);
	});
});

describe('classifyScreen', () => {
	// 실제 Safari 27.2 캡처를 sRGB 로 옮겨 잰 값(docs/checks/inline-video.md)
	it('잰 영상 색은 영상 기준 안에서 그 색이다', () => {
		expect(classifyScreen([248, 36, 0], VIDEO_LIMIT)).toBe('red');
		expect(classifyScreen([62, 252, 0], VIDEO_LIMIT)).toBe('green');
		expect(classifyScreen([27, 35, 255], VIDEO_LIMIT)).toBe('blue');
	});

	it('잰 텍스처 색은 텍스처 기준 안에서 그 색이다', () => {
		expect(classifyScreen([255, 2, 255], TEXTURE_LIMIT)).toBe('magenta');
		expect(classifyScreen([3, 255, 255], TEXTURE_LIMIT)).toBe('cyan');
		expect(classifyScreen([255, 255, 2], TEXTURE_LIMIT)).toBe('yellow');
		expect(classifyScreen([255, 128, 0], TEXTURE_LIMIT)).toBe('orange');
	});

	it('기준보다 먼 색과 검정은 어느 색도 아니다', () => {
		expect(classifyScreen([0, 0, 0], VIDEO_LIMIT)).toBe('other');
		expect(classifyScreen([128, 128, 128], VIDEO_LIMIT)).toBe('other');
		expect(classifyScreen([62, 252, 0], TEXTURE_LIMIT)).toBe('other');
		expect(classifyScreen([255, 64, 0], TEXTURE_LIMIT)).toBe('other');
	});
});
