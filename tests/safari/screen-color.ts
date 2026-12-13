import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';

// Safari 의 WebDriver 화면 캡처는 창이 놓인 화면의 색 공간으로 찍힌다. 내장 화면에서는 PNG 의 cICP 덩어리에 Display P3
// 를 적고(원색 12, 전달 함수 13 = sRGB 곡선), 외부 화면에서는 cICP 없이 그 화면의 ICC 프로필(iCCP)을 단다. sRGB 의 순수한
// 초록 (0, 255, 0) 이 P3 로는 (117, 251, 76) 이라 그대로 견주면 빨강 채널이 크게 어긋난다. 그래서 잰 점을 sRGB 로 옮긴
// 뒤 시험 매체의 색으로 가른다. 가르는 기준은 실제 Safari 캡처에서 잰 값에 맞춘 이 파일만의 것이다.

export type Rgb = readonly [number, number, number];
/** 캡처의 픽셀 좌표 */
export type ScreenRect = { x: number; y: number; w: number; h: number };
type Convert = (rgb: Rgb) => [number, number, number];

const SRGB_PRIMARIES = 1;
const DISPLAY_P3_PRIMARIES = 12;
const SRGB_TRANSFER = 13;

// Display P3(D65) 의 선형 값을 sRGB(D65) 의 선형 값으로 옮기는 행렬
const P3_TO_SRGB = [
	[1.2249401, -0.2249404, 0],
	[-0.0420569, 1.0420571, 0],
	[-0.0196376, -0.0786361, 1.0982735]
] as const;

// ICC 의 연결 공간(XYZ, D50)을 sRGB(D65) 의 선형 값으로 옮기는 행렬(Bradford 로 D50 → D65 를 맞춘 것)
const XYZ_D50_TO_SRGB = [
	[3.1338561, -1.6168667, -0.4906146],
	[-0.9787684, 1.9161415, 0.033454],
	[0.0719453, -0.2289914, 1.4052427]
] as const;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);

// 선형 sRGB 값을 8비트로 적는다. sRGB 밖의 값은 가장자리로 자른다.
const encode = (l: number) => Math.round(toGamma(Math.min(Math.max(l, 0), 1)) * 255);

const apply = (m: readonly (readonly number[])[], v: readonly number[]) =>
	m.map((row) => row[0]! * v[0]! + row[1]! * v[1]! + row[2]! * v[2]!);

// 8비트 Display P3 값 하나를 8비트 sRGB 로 옮긴다. sRGB 밖의 값은 가장자리로 자른다.
export function displayP3ToSrgb(rgb: Rgb): [number, number, number] {
	return apply(P3_TO_SRGB, rgb.map((c) => toLinear(c / 255))).map(encode) as [number, number, number];
}

// 행렬·곡선 꼴의 RGB 화면 ICC 프로필(rXYZ·gXYZ·bXYZ 와 rTRC·gTRC·bTRC)로 8비트 값을 8비트 sRGB 로 옮기는 함수를 만든다.
// 그 꼴이 아니면(표 꼴만 있거나 RGB 가 아니면) 짐작하지 않고 던진다.
export function iccToSrgb(icc: Buffer): Convert {
	if (icc.length < 132 || icc.toString('latin1', 36, 40) !== 'acsp') throw new Error('캡처의 ICC 프로필을 읽지 못한다');
	const space = icc.toString('latin1', 16, 20);
	const pcs = icc.toString('latin1', 20, 24);
	if (space !== 'RGB ' || pcs !== 'XYZ ') throw new Error(`캡처의 ICC 프로필을 쓸 수 없다(색 공간 '${space}', 연결 공간 '${pcs}')`);
	const tags = new Map<string, Buffer>();
	const count = icc.readUInt32BE(128);
	for (let i = 0; i < count; i++) {
		const at = 132 + i * 12;
		const offset = icc.readUInt32BE(at + 4);
		tags.set(icc.toString('latin1', at, at + 4), icc.subarray(offset, offset + icc.readUInt32BE(at + 8)));
	}
	const tag = (sig: string) => {
		const t = tags.get(sig);
		if (!t) throw new Error(`캡처의 ICC 프로필이 행렬·곡선 꼴이 아니다(${sig} 가 없다)`);
		return t;
	};
	// 열이 원색 r·g·b 의 XYZ 인 행렬: XYZ(D50) = M · 선형 RGB
	const columns = ['rXYZ', 'gXYZ', 'bXYZ'].map((sig) => [8, 12, 16].map((o) => tag(sig).readInt32BE(o) / 65536));
	const toXyz = [0, 1, 2].map((row) => columns.map((col) => col[row]!));
	const curves = ['rTRC', 'gTRC', 'bTRC'].map((sig) => curveTable(tag(sig)));
	const m = XYZ_D50_TO_SRGB.map((row) => [0, 1, 2].map((k) => row[0] * toXyz[0]![k]! + row[1] * toXyz[1]![k]! + row[2] * toXyz[2]![k]!));
	return (rgb) => apply(m, rgb.map((c, i) => curves[i]![c]!)).map(encode) as [number, number, number];
}

// ICC 곡선 태그(curv 또는 para)를 8비트 입력 256 칸의 선형 값 표로 만든다
function curveTable(t: Buffer): number[] {
	const type = t.toString('latin1', 0, 4);
	let f: (x: number) => number;
	if (type === 'curv') {
		const n = t.readUInt32BE(8);
		if (n === 0) f = (x) => x;
		else if (n === 1) {
			const g = t.readUInt16BE(12) / 256;
			f = (x) => x ** g;
		} else {
			const at = (i: number) => t.readUInt16BE(12 + i * 2) / 65535;
			f = (x) => {
				const p = x * (n - 1);
				const i = Math.min(Math.floor(p), n - 2);
				return at(i) + (at(i + 1) - at(i)) * (p - i);
			};
		}
	} else if (type === 'para') {
		const kind = t.readUInt16BE(8);
		const counts = [1, 3, 4, 5, 7];
		if (kind > 4) throw new Error(`캡처의 ICC 곡선을 모른다(para 꼴 ${kind})`);
		const [g = 1, a = 1, b = 0, c = 0, d = 0, e = 0, ff = 0] = Array.from({ length: counts[kind]! }, (_, i) => t.readInt32BE(12 + i * 4) / 65536);
		const pow = (x: number) => Math.max(a * x + b, 0) ** g;
		f = [
			(x: number) => x ** g,
			(x: number) => (x >= -b / a ? pow(x) : 0),
			(x: number) => (x >= -b / a ? pow(x) + c : c),
			(x: number) => (x >= d ? pow(x) : c * x),
			(x: number) => (x >= d ? pow(x) + e : c * x + ff)
		][kind]!;
	} else throw new Error(`캡처의 ICC 곡선을 모른다(${type})`);
	return Array.from({ length: 256 }, (_, i) => f(i / 255));
}

/** 캡처가 적은 색 공간. 기록에 쓴다 */
export function captureColorSpace(png: Buffer): string {
	const found = colorChunks(png);
	if (found.cicp) return `cICP 원색 ${found.cicp[0]} 전달 함수 ${found.cicp[1]}`;
	return found.icc ? 'ICC 프로필' : '적지 않음(sRGB 로 본다)';
}

/**
 * 화면 캡처 사각형 안 5×5 점의 채널별 중앙값을 sRGB 로 옮긴 값. 점은 가장자리를 피해 사각형을 6등분한 자리에 둔다.
 * 캡처가 sRGB 거나 색 공간을 적지 않았으면 그대로, 다른 색 공간이면 점마다 sRGB 로 옮긴 뒤 중앙값을 낸다.
 * 옮길 수 없는 색 공간이면 짐작하지 않고 던진다.
 */
export function sampleScreenRgb(png: Buffer, rect: ScreenRect): [number, number, number] {
	const convert = converterOf(png) ?? ((rgb: Rgb): [number, number, number] => [rgb[0], rgb[1], rgb[2]]);
	const img = PNG.sync.read(png);
	const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
	const channels: [number[], number[], number[]] = [[], [], []];
	for (let i = 1; i <= 5; i++)
		for (let j = 1; j <= 5; j++) {
			const x = clamp(Math.round(rect.x + (rect.w * i) / 6), img.width - 1);
			const y = clamp(Math.round(rect.y + (rect.h * j) / 6), img.height - 1);
			const at = (y * img.width + x) * 4;
			convert([img.data[at] ?? 0, img.data[at + 1] ?? 0, img.data[at + 2] ?? 0]).forEach((c, k) => channels[k]!.push(c));
		}
	const median = (v: number[]) => v.toSorted((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
	return [median(channels[0]), median(channels[1]), median(channels[2])];
}

// 시험 매체의 단색(scripts/fixtures/make-probe-media.sh). 영상의 세 정지 자리와 그림의 네 칸이다.
const SCREEN_COLORS = [
	['red', [255, 0, 0]],
	['green', [0, 255, 0]],
	['blue', [0, 0, 255]],
	['magenta', [255, 0, 255]],
	['cyan', [0, 255, 255]],
	['yellow', [255, 255, 0]],
	['orange', [255, 128, 0]]
] as const;

export type ScreenColor = (typeof SCREEN_COLORS)[number][0] | 'other';

// 가장 가까운 시험 색을 고르되, 채널 하나라도 기준보다 멀면 어느 색도 아니다(other). 기준은 실제 Safari 27.2 캡처를
// sRGB 로 옮겨 잰 값(2026-12-13, macOS 26.7.3)에 맞춘다. 잰 값은 아래 주석과 tests/integration/screen-color.test.ts 에 있다.
/** 영상. H.264 의 YUV 변환을 거쳐 빨강 (248, 36, 0), 초록 (62, 252, 0), 파랑 (27, 35, 255) 으로 그려졌다(가장 먼 채널 차 62) */
export const VIDEO_LIMIT = 80;
/** WebGL 텍스처. 그림의 값에서 채널 차 3 안으로 그려졌다 */
export const TEXTURE_LIMIT = 16;

/** 채널 차의 가장 큰 값 */
export const channelDistance = (a: Rgb, b: Rgb): number => Math.max(...a.map((c, i) => Math.abs(c - (b[i] ?? 0))));

/** sRGB 값을 시험 매체의 색 이름으로 가른다. 가장 가까운 색도 limit 보다 멀면 other 다 */
export function classifyScreen(rgb: Rgb, limit: number): ScreenColor {
	let best: ScreenColor = 'other';
	let bestDistance = limit + 1;
	for (const [name, ref] of SCREEN_COLORS) {
		const d = channelDistance(rgb, ref);
		if (d < bestDistance) {
			best = name;
			bestDistance = d;
		}
	}
	return best;
}

/** 시험 색 이름의 sRGB 값 */
export const screenColorRgb = (name: Exclude<ScreenColor, 'other'>): Rgb =>
	SCREEN_COLORS.find(([n]) => n === name)?.[1] ?? [0, 0, 0];

/** 화면 캡처의 사각형 색을 시험 매체의 색 이름으로 가른다 */
export function sampleScreenColor(png: Buffer, rect: ScreenRect, limit: number): ScreenColor {
	return classifyScreen(sampleScreenRgb(png, rect), limit);
}

// PNG 덩어리에서 색 공간을 적은 덩어리(cICP 의 원색·전달 함수, iCCP 의 프로필)를 읽는다
function colorChunks(png: Buffer): { cicp: [number, number] | null; icc: Buffer | null } {
	let cicp: [number, number] | null = null;
	let icc: Buffer | null = null;
	for (let at = 8; at + 8 <= png.length; ) {
		const length = png.readUInt32BE(at);
		const type = png.toString('latin1', at + 4, at + 8);
		if (type === 'cICP') cicp = [png[at + 8] ?? 0, png[at + 9] ?? 0];
		if (type === 'iCCP') {
			// 이름(끝에 0), 압축 방식(0 = zlib), 압축한 프로필
			const body = png.subarray(at + 8, at + 8 + length);
			icc = inflateSync(body.subarray(body.indexOf(0) + 2));
		}
		if (type === 'IDAT') break;
		at += 12 + length;
	}
	return { cicp, icc };
}

// sRGB 로 옮기는 함수를 정한다. sRGB 면 null 이다. cICP 가 있으면 그것을 따르고, 없으면 iCCP 의 프로필을 쓴다.
function converterOf(png: Buffer): Convert | null {
	const { cicp, icc } = colorChunks(png);
	if (cicp) {
		const [primaries, transfer] = cicp;
		if (transfer === SRGB_TRANSFER && primaries === SRGB_PRIMARIES) return null;
		if (transfer === SRGB_TRANSFER && primaries === DISPLAY_P3_PRIMARIES) return displayP3ToSrgb;
		throw new Error(`캡처의 색 공간을 모른다(cICP 원색 ${primaries}, 전달 함수 ${transfer})`);
	}
	return icc ? iccToSrgb(icc) : null;
}
