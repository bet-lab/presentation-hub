import { PNG } from 'pngjs';
import { classify, type ColorName, type Rgb } from './color.ts';

// 화면 캡처의 픽셀 좌표. 시험은 deviceScaleFactor 1 로 돌아 CSS 픽셀과 같다.
export type Rect = { x: number; y: number; w: number; h: number };

const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);

const median = (values: number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * 사각형 안 5×5 점의 채널별 중앙값. 점은 가장자리를 피해 사각형을 6등분한 자리에 둔다.
 * 한두 점이 테두리나 이음매에 걸려도 중앙값은 그 칸의 색이다.
 */
export function sampleRgb(png: Buffer, rect: Rect): Rgb {
	const img = PNG.sync.read(png);
	const r: number[] = [];
	const g: number[] = [];
	const b: number[] = [];
	for (let i = 1; i <= 5; i++)
		for (let j = 1; j <= 5; j++) {
			const x = clamp(Math.round(rect.x + (rect.w * i) / 6), img.width - 1);
			const y = clamp(Math.round(rect.y + (rect.h * j) / 6), img.height - 1);
			const at = (y * img.width + x) * 4;
			r.push(img.data[at] ?? 0);
			g.push(img.data[at + 1] ?? 0);
			b.push(img.data[at + 2] ?? 0);
		}
	return [median(r), median(g), median(b)];
}

/** 사각형의 색을 시험 매체의 색 이름으로 가른다 */
export function sampleColor(png: Buffer, rect: Rect): ColorName {
	return classify(sampleRgb(png, rect));
}

/** 캡처에서 왼쪽 위 첫 픽셀과 색이 다른 픽셀의 수. 0 이면 한 가지 색뿐인 화면이다 */
export function pixelsUnlikeCorner(png: Buffer): number {
	const img = PNG.sync.read(png);
	let count = 0;
	for (let at = 4; at < img.data.length; at += 4) {
		if (
			img.data[at] !== img.data[0] ||
			img.data[at + 1] !== img.data[1] ||
			img.data[at + 2] !== img.data[2] ||
			img.data[at + 3] !== img.data[3]
		) {
			count += 1;
		}
	}
	return count;
}

/** 크기가 같은 두 캡처의 사각형 안에서 채널(RGBA) 하나라도 다른 픽셀의 수. 크기가 다르거나 사각형이 캡처 밖이면 던진다 */
export function differingPixelsIn(a: Buffer, b: Buffer, rect: Rect): number {
	const one = PNG.sync.read(a);
	const two = PNG.sync.read(b);
	if (one.width !== two.width || one.height !== two.height) {
		throw new Error(`캡처의 크기가 다르다: ${one.width}×${one.height}, ${two.width}×${two.height}`);
	}
	if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > one.width || rect.y + rect.h > one.height) {
		throw new Error(`사각형이 캡처 밖이다: ${JSON.stringify(rect)}, ${one.width}×${one.height}`);
	}
	let count = 0;
	for (let y = rect.y; y < rect.y + rect.h; y++)
		for (let x = rect.x; x < rect.x + rect.w; x++) {
			const at = (y * one.width + x) * 4;
			if (
				one.data[at] !== two.data[at] ||
				one.data[at + 1] !== two.data[at + 1] ||
				one.data[at + 2] !== two.data[at + 2] ||
				one.data[at + 3] !== two.data[at + 3]
			) {
				count += 1;
			}
		}
	return count;
}

/**
 * 크기가 같은 두 캡처의 차이: 채널(RGBA) 하나라도 다른 픽셀의 수와, 그 가운데 가장 큰 채널 하나의 차(0–255). rect 가 있으면 그 안만
 * 본다. 크기가 다르거나 사각형이 캡처 밖이면 던진다
 */
export function pixelChange(a: Buffer, b: Buffer, rect?: Rect): { pixels: number; channel: number } {
	const one = PNG.sync.read(a);
	const two = PNG.sync.read(b);
	if (one.width !== two.width || one.height !== two.height) {
		throw new Error(`캡처의 크기가 다르다: ${one.width}×${one.height}, ${two.width}×${two.height}`);
	}
	const area = rect ?? { x: 0, y: 0, w: one.width, h: one.height };
	if (area.x < 0 || area.y < 0 || area.x + area.w > one.width || area.y + area.h > one.height) {
		throw new Error(`사각형이 캡처 밖이다: ${JSON.stringify(area)}, ${one.width}×${one.height}`);
	}
	let pixels = 0;
	let channel = 0;
	for (let y = area.y; y < area.y + area.h; y++)
		for (let x = area.x; x < area.x + area.w; x++) {
			const at = (y * one.width + x) * 4;
			let most = 0;
			for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs((one.data[at + c] ?? 0) - (two.data[at + c] ?? 0)));
			if (most > 0) pixels += 1;
			channel = Math.max(channel, most);
		}
	return { pixels, channel };
}

/** 크기가 같은 두 캡처에서 채널(RGBA) 하나라도 다른 픽셀의 수. 크기가 다르면 던진다 */
export function differingPixels(a: Buffer, b: Buffer): number {
	const one = PNG.sync.read(a);
	const two = PNG.sync.read(b);
	if (one.width !== two.width || one.height !== two.height) {
		throw new Error(`캡처의 크기가 다르다: ${one.width}×${one.height}, ${two.width}×${two.height}`);
	}
	let count = 0;
	for (let at = 0; at < one.data.length; at += 4) {
		if (
			one.data[at] !== two.data[at] ||
			one.data[at + 1] !== two.data[at + 1] ||
			one.data[at + 2] !== two.data[at + 2] ||
			one.data[at + 3] !== two.data[at + 3]
		) {
			count += 1;
		}
	}
	return count;
}
