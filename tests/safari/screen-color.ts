import { PNG } from 'pngjs';
import type { ColorName } from '../helpers/color.ts';
import { sampleColor, type Rect } from '../helpers/png.ts';

// Safari 의 WebDriver 화면 캡처는 화면의 색 공간(Display P3)으로 찍히고, PNG 의 cICP 덩어리에 그것을 적는다
// (원색 12 = Display P3, 전달 함수 13 = sRGB 곡선). sRGB 의 순수한 초록 (0, 255, 0) 이 P3 로는 (117, 251, 76) 이라
// 그대로 classify 하면 빨강 채널이 꺼짐 기준(100)을 넘는다. 그래서 잴 사각형만 sRGB 로 옮긴 뒤 sampleColor 로 가른다.

const SRGB_PRIMARIES = 1;
const DISPLAY_P3_PRIMARIES = 12;
const SRGB_TRANSFER = 13;

// Display P3(D65) 의 선형 값을 sRGB(D65) 의 선형 값으로 옮기는 행렬
const P3_TO_SRGB = [
	[1.2249401, -0.2249404, 0],
	[-0.0420569, 1.0420571, 0],
	[-0.0196376, -0.0786361, 1.0982735]
] as const;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);

// 8비트 Display P3 값 하나를 8비트 sRGB 로 옮긴다. sRGB 밖의 값은 가장자리로 자른다.
export function displayP3ToSrgb(rgb: readonly [number, number, number]): [number, number, number] {
	const lin = rgb.map((c) => toLinear(c / 255));
	return P3_TO_SRGB.map((row) => {
		const l = Math.min(Math.max(row[0] * lin[0]! + row[1] * lin[1]! + row[2] * lin[2]!, 0), 1);
		return Math.round(toGamma(l) * 255);
	}) as [number, number, number];
}

// 화면 캡처의 사각형 색을 가른다. 캡처가 적은 색 공간이 sRGB 거나 적지 않았으면 그대로, Display P3 면 sRGB 로 옮겨 가른다.
// 다른 색 공간이면 짐작하지 않고 던진다.
export function sampleScreenColor(png: Buffer, rect: Rect): ColorName {
	const space = colorSpace(png);
	if (space === 'srgb') return sampleColor(png, rect);
	const img = PNG.sync.read(png);
	const x0 = Math.max(Math.floor(rect.x), 0);
	const y0 = Math.max(Math.floor(rect.y), 0);
	const w = Math.max(Math.min(Math.ceil(rect.x + rect.w), img.width) - x0, 1);
	const h = Math.max(Math.min(Math.ceil(rect.y + rect.h), img.height) - y0, 1);
	const crop = new PNG({ width: w, height: h });
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const from = ((y0 + y) * img.width + x0 + x) * 4;
			const to = (y * w + x) * 4;
			const [r, g, b] = displayP3ToSrgb([img.data[from]!, img.data[from + 1]!, img.data[from + 2]!]);
			crop.data.set([r, g, b, img.data[from + 3]!], to);
		}
	return sampleColor(PNG.sync.write(crop), { x: rect.x - x0, y: rect.y - y0, w: rect.w, h: rect.h });
}

// PNG 덩어리에서 색 공간을 읽는다. cICP 가 있으면 그것을 따르고, 없는데 iCCP 가 있으면 모르는 것으로 본다.
function colorSpace(png: Buffer): 'srgb' | 'display-p3' {
	let iccp = false;
	for (let at = 8; at + 8 <= png.length; ) {
		const length = png.readUInt32BE(at);
		const type = png.toString('latin1', at + 4, at + 8);
		if (type === 'cICP') {
			const primaries = png[at + 8]!;
			const transfer = png[at + 9]!;
			if (transfer === SRGB_TRANSFER && primaries === SRGB_PRIMARIES) return 'srgb';
			if (transfer === SRGB_TRANSFER && primaries === DISPLAY_P3_PRIMARIES) return 'display-p3';
			throw new Error(`캡처의 색 공간을 모른다(cICP 원색 ${primaries}, 전달 함수 ${transfer})`);
		}
		if (type === 'iCCP') iccp = true;
		if (type === 'IDAT') break;
		at += 12 + length;
	}
	if (iccp) throw new Error('캡처의 색 공간을 모른다(cICP 없이 ICC 프로필만 있다)');
	return 'srgb';
}
