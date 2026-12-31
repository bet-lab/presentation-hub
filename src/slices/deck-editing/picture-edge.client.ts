// 그림이 화면의 위나 아래 끝까지 찬 구간을 목록과 같은 작은 그림에서 찾는다. 그런 구간을 만든 모양 그대로 가운데에 놓으면 끊긴 자리가 보인다.
import { outputDeck } from './output.client.ts';
import type { EditorView } from './editor.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { isStale, readPictures, segmentRows } from './segment-list.client.ts';

type Picture = Pick<ImageData, 'width' | 'height' | 'data'>;

/** 바탕과 다르다고 보는 RGB 차의 합 */
const OTHER = 24;
/** 끝줄에서 바탕과 다른 색이 이만큼을 넘으면 찬 것으로 본다 */
const SHARE = 0.03;

/** 바탕을 고를 때 견줄 화소의 간격 */
const SAMPLE = 3;

const colorAt = ({ width, data }: Picture, x: number, y: number) => {
	const at = (y * width + x) * 4;
	return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0] as const;
};
type Color = ReturnType<typeof colorAt>;
const differs = (a: Color, b: Color) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > OTHER;

/** 가장 많은 색 */
function baseColor(image: Picture): Color {
	const seen = new Map<number, number>();
	let best = 0;
	for (let y = 1; y < image.height; y += SAMPLE) {
		for (let x = 1; x < image.width; x += SAMPLE) {
			const [r, g, b] = colorAt(image, x, y);
			const key = (r << 16) | (g << 8) | b;
			const count = (seen.get(key) ?? 0) + 1;
			seen.set(key, count);
			if (count > (seen.get(best) ?? 0)) best = key;
		}
	}
	return [best >> 16, (best >> 8) & 255, best & 255];
}

/** 위나 아래 끝까지 그림이 찼는지. 맨 끝줄은 가장자리가 섞여 그려질 수 있어 끝에서 둘째 줄을 본다 */
export function reachesEdge(image: Picture): boolean {
	const base = baseColor(image);
	return [1, image.height - 2].some((y) => {
		let count = 0;
		for (let x = 0; x < image.width; x++) if (differs(colorAt(image, x, y), base)) count++;
		return count / image.width > SHARE;
	});
}

/** 서버가 한꺼번에 찍는 두 장까지만 청해 저장과 알림이 쓸 연결을 남긴다 */
const LIMIT = 2;

type Tools = { request?: typeof fetch; read?(blob: Blob): Promise<Picture> };

async function readPixels(blob: Blob): Promise<Picture> {
	const image = await createImageBitmap(blob);
	const { width, height } = image;
	const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
	if (!context) throw new Error('그림을 읽을 수 없습니다.');
	context.drawImage(image, 0, 0);
	image.close();
	return context.getImageData(0, 0, width, height);
}

/** 모양 그대로 가운데에 놓아 위아래에 여백이 생긴 구간은 장면의 자리만 본다. 여백에 걸친 쪽 번호와 출처 줄은 장면의 그림이 아니라 지운다 */
function sceneOnly(image: Picture, { canvas: made }: SegmentJson, deck: DeckJson['canvas']): Picture {
	if (!made || made.fit || made.h >= deck.h) return image;
	const inset = Math.round((deck.h - made.h) / 2 * image.height / deck.h);
	const { width } = image;
	const height = image.height - 2 * inset;
	const data = image.data.slice(inset * width * 4, (inset + height) * width * 4);
	const margin = colorAt(image, 0, 0);
	const near = Math.ceil(width / 40);
	for (let y = inset + height; y < image.height; y++) {
		for (let x = 0; x < width; x++) {
			if (!differs(colorAt(image, x, y), margin)) continue;
			for (let i = Math.max(0, x - near); i < Math.min(width, x + near); i++) data.set(margin, ((height - 2) * width + i) * 4);
		}
	}
	return { width, height, data };
}

/**
 * ids 가운데 끝까지 찬 구간. 모든 멈춤점의 그림을 읽었을 때만 complete가 true다. 하나라도 읽지 못하면 결과를 쓸 수 없어 나머지를 그만 읽는다.
 * changed는 읽는 동안 밖에서 덱이나 장면이 바뀌거나 덱이 지워져 읽지 못한 것이다.
 * 저장한 파일의 그림을 읽으므로 view는 저장을 끝낸 것이어야 한다
 */
export async function edgeSegments(
	view: EditorView, options: { ids: readonly string[]; signal: AbortSignal; progress(done: number, total: number): void },
	{ request = fetch, read = readPixels }: Tools = {}
): Promise<{ complete: boolean; changed: boolean; ids: string[] }> {
	const { rows, count } = segmentRows({ deck: outputDeck(view.deck), generation: view.generation });
	const stops = rows.filter((row) => options.ids.includes(row.id) && !row.missing).flatMap(({ id, first, segment }) =>
		Array.from({ length: 1 + segment.beats.length }, (_, beat) => ({ id, segment, index: first + beat })));
	const halt = new AbortController();
	const signal = AbortSignal.any([options.signal, halt.signal]);
	const found = new Set<string>();
	let done = 0;
	options.progress(done, stops.length);
	const pictures = await readPictures(view, count, signal, request);
	if (pictures.state !== 'ready') return { complete: false, changed: pictures.state === 'failed' && !!pictures.stale, ids: [] };
	let changed = false;
	const waiting = stops.values();
	const take = async () => {
		for (const { id, segment, index } of waiting) {
			const response = await request(pictures.url(index), { signal });
			if (!response.ok) {
				changed ||= isStale(response);
				throw new Error('그림을 받지 못했습니다.');
			}
			const image = await read(await response.blob());
			signal.throwIfAborted();
			if (reachesEdge(sceneOnly(image, segment, view.deck.canvas))) found.add(id);
			options.progress(++done, stops.length);
		}
	};
	const complete = await Promise.all(Array.from({ length: LIMIT }, take)).then(() => true, () => {
		halt.abort();
		return false;
	});
	return { complete, changed, ids: rows.filter(({ id }) => found.has(id)).map(({ id }) => id) };
}
