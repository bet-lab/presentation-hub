import { PNG } from 'pngjs';
import { classify, type ColorName } from './color.ts';

// 화면 캡처의 픽셀 좌표(deviceScaleFactor 1 이면 CSS 픽셀과 같다)
export type Rect = { x: number; y: number; w: number; h: number };

// 사각형 안 5×5 점의 채널별 중앙값을 classify 한다. 점은 가장자리를 피해 사각형을 6등분한 자리에 둔다.
export function sampleColor(png: Buffer, rect: Rect): ColorName {
	const img = PNG.sync.read(png);
	const channels: [number[], number[], number[]] = [[], [], []];
	for (let i = 1; i <= 5; i++)
		for (let j = 1; j <= 5; j++) {
			const x = clamp(Math.round(rect.x + (rect.w * i) / 6), img.width - 1);
			const y = clamp(Math.round(rect.y + (rect.h * j) / 6), img.height - 1);
			const at = (y * img.width + x) * 4;
			for (let c = 0; c < 3; c++) channels[c]!.push(img.data[at + c]!);
		}
	const [r, g, b] = channels.map(median) as [number, number, number];
	return classify([r, g, b]);
}

function clamp(v: number, max: number): number {
	return Math.min(Math.max(v, 0), max);
}

function median(values: number[]): number {
	return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
}
