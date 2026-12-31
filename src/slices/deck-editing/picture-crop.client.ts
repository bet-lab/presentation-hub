import type { JsonObject } from './format.wire.ts';
import { fieldName, type FieldPath } from './inspector.client.ts';
import type { FieldJson } from './ports.ts';

// 그림의 구도를 정하는 셈. 장면이 그리는 식(scene-kit 의 pictureView)과 같은 부분을 내며 tests/contract/picture-crop.test.ts 가 대조한다.
// 자리와 크기는 원본의 너비와 높이에 대한 비율이고, picture 와 frame 은 그림과 틀의 가로세로 비다

/** fit 은 'fill' 이면 틀을 채우고 나머지는 그림 전체를 보인다. 배율은 틀을 채우는 가장 작은 크기가 1 이다 */
export type Crop = { fit: string; zoom: number; centerX: number; centerY: number };
export type Part = { x: number; y: number; w: number; h: number };
/** media 는 그림 칸, words 는 그 그림의 설명 칸이다. first 는 처음 맞춤이고 most 는 가장 큰 배율이다 */
export type CropFields = { media: string; words: string | null; first: string; most: number };
/** item 은 그림과 구도를 담은 묶음이고 path 는 그 자리다. wordsLabel 은 그림의 설명 칸 이름이다 */
export type CropItem = { fields: CropFields; item: JsonObject; path: FieldPath; wordsLabel: string };
/** own 은 그림이 제 폭과 높이를 가졌는지다. 어느 하나라도 적지 않은 SVG 는 거짓이다 */
export type Size = { w: number; h: number; own: boolean };

/** 구도를 이루는 수 칸. 자르기 창이 맡으므로 속성에는 따로 보이지 않는다 */
export const CROP_NUMBERS: readonly string[] = ['zoom', 'centerX', 'centerY'];

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
/** 원본 한 변의 만분의 일까지만 적는다 */
const place = (value: number): number => Math.round(value * 10_000) / 10_000;

/** 묶음이 그림 하나와 그 구도를 담았으면 그 칸들 */
export function cropFields(fields: Record<string, FieldJson>): CropFields | null {
	const { fit, zoom } = fields;
	const media = Object.keys(fields).filter((key) => fields[key].kind === 'media');
	if (fit?.kind !== 'select' || !fit.options.includes('fill') || fit.options.length < 2 || media.length !== 1) return null;
	if (zoom?.kind !== 'number' || CROP_NUMBERS.some((key) => fields[key]?.kind !== 'number')) return null;
	return {
		media: media[0], words: Object.keys(fields).find((key) => fields[key].kind === 'text') ?? null, first: fit.options[0], most: zoom.max ?? 8
	};
}

export function cropItem(declarations: Record<string, FieldJson>, item: JsonObject, path: FieldPath): CropItem | null {
	const fields = cropFields(declarations);
	return fields && { fields, item, path, wordsLabel: fields.words ? fieldName(declarations[fields.words]) : '' };
}

export function cropOf({ fit, zoom, centerX, centerY }: JsonObject): Crop | null {
	return typeof fit === 'string' && typeof zoom === 'number' && typeof centerX === 'number' && typeof centerY === 'number'
		? { fit, zoom, centerX, centerY } : null;
}
export const withCrop = (item: JsonObject, crop: Crop): JsonObject => ({ ...item, ...crop });
export const resetCrop = (first: string): Crop => ({ fit: first, zoom: 1, centerX: 0.5, centerY: 0.5 });
export const isCropped = ({ fit, zoom, centerX, centerY }: Crop): boolean => fit === 'fill' && (zoom !== 1 || centerX !== 0.5 || centerY !== 0.5);
export const sameCrop = (a: Crop, b: Crop): boolean =>
	a.fit === b.fit && a.zoom === b.zoom && a.centerX === b.centerX && a.centerY === b.centerY;

/** 비율이 같은 그림인지. 크기만 바꾼 사본은 변을 정수로 맞추느라 반 px 까지 어긋난다 */
export function sameShape(a: Size, b: Size): boolean {
	const [small, big] = a.w * a.h <= b.w * b.h ? [a, b] : [b, a];
	const ratio = big.w / big.h;
	return Math.abs(small.w - small.h * ratio) <= 0.5 || Math.abs(small.h - small.w / ratio) <= 0.5;
}

/** 고유 크기가 없는 그림에서 같은 부분을 그리는 `border-image` 값. scene-kit 의 pictureBorder 와 같다 */
export const cropBorder = (view: string, url: string): string => `url(${JSON.stringify(url)}) ${view.slice('inset('.length, -1)} fill / 0 stretch`;

/** 틀에 보이는 부분 */
export function visiblePart({ fit, zoom, centerX, centerY }: Crop, picture: number, frame: number): Part {
	if (fit !== 'fill') return { x: 0, y: 0, w: 1, h: 1 };
	const w = Math.min(1, frame / picture) / zoom, h = Math.min(1, picture / frame) / zoom;
	return { x: clamp(centerX - w / 2, 0, 1 - w), y: clamp(centerY - h / 2, 0, 1 - h), w, h };
}

/** 중심을 보이는 부분의 한가운데로 맞춘다. 끝을 넘겨 적은 중심이 남으면 되돌아올 때 한동안 움직이지 않는다 */
export function reframe(crop: Crop, picture: number, frame: number): Crop {
	const { x, y, w, h } = visiblePart({ ...crop, fit: 'fill' }, picture, frame);
	return { fit: 'fill', zoom: crop.zoom, centerX: place(x + w / 2), centerY: place(y + h / 2) };
}

export function moveBy(crop: Crop, dx: number, dy: number, picture: number, frame: number): Crop {
	const from = reframe(crop, picture, frame);
	return reframe({ ...from, centerX: from.centerX + dx, centerY: from.centerY + dy }, picture, frame);
}

export function zoomTo(crop: Crop, zoom: number, most: number, picture: number, frame: number): Crop {
	const from = reframe(crop, picture, frame);
	return reframe({ ...from, zoom: Math.round(clamp(zoom, 1, most) * 100) / 100 }, picture, frame);
}

/** 모서리를 끈 만큼 보이는 부분을 키우거나 줄인다. corner 는 끄는 모서리의 쪽이고 맞은편 모서리는 제자리에 있다 */
export function dragCorner(
	crop: Crop, [u, v]: readonly [1 | -1, 1 | -1], dx: number, dy: number, most: number, picture: number, frame: number
): Crop {
	const { x, y, w, h } = visiblePart({ ...crop, fit: 'fill' }, picture, frame);
	const wide = (u * dx) / w, high = (v * dy) / h;
	const grown = 1 + (Math.abs(wide) > Math.abs(high) ? wide : high);
	const room = Math.min((u > 0 ? 1 - x : x + w) / w, (v > 0 ? 1 - y : y + h) / h);
	const scale = clamp(grown, crop.zoom / most, Math.min(room, crop.zoom));
	const width = w * scale, height = h * scale;
	return {
		fit: 'fill', zoom: place(crop.zoom / scale),
		centerX: place(u > 0 ? x + width / 2 : x + w - width / 2), centerY: place(v > 0 ? y + height / 2 : y + h - height / 2)
	};
}
