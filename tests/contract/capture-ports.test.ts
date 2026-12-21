// PDF 를 찍는 포트의 계약. stage-build(pdf-command.server.ts)는 capture 를 import하지 않으므로 찍을 것과 찍은 결과의 꼴을 따로
// 적는다. 배선(src/apps/cli/print-deck.ts)이 capture 의 capturePdf 에 매체 창구를 묶어 stage-build 의 포트로 넘긴다. 여기서 둘이
// 맞는지 본다: 찍을 것은 stage-build 의 요청에서 매체를 찾을 뿌리를 뺀 것이 capture 의 입력과 같고, 결과와 엔진의 이름은 두 방향으로
// 대입된다. 한쪽만 고치면 svelte-check 가 여기서 실패한다.
import { captureMedia, type ServeCaptureMedia } from '../../src/platform/capture-server.server.ts';
import type { MediaShelf } from '../../src/slices/media/index.server.ts';
import { describe, expect, it } from 'vitest';
import type { CapturePdfInputJson, CapturePdfJson, PdfEngine, ReadThumbnail, ServeMedia } from '../../src/slices/capture/index.server.ts';
import type { ExpandThumbnail, PdfEngineJson, PdfRequestJson, PdfResultJson, PreviewDeck, ThumbnailSourceJson } from '../../src/slices/stage-build/index.server.ts';
import { previewDeck } from '../../src/slices/scene-catalog/index.server.ts';
import { loadMessage } from '../../src/slices/scene-catalog/index.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const sameInput: Same<Omit<PdfRequestJson, 'contentRoot' | 'hubRoot'>, CapturePdfInputJson> = true;
const sameResult: Same<PdfResultJson, CapturePdfJson> = true;
const sameEngine: Same<PdfEngineJson, PdfEngine> = true;

const sameMedia: Same<ServeMedia, ServeCaptureMedia> = true;
const sameServe: Same<Parameters<typeof captureMedia>[0], MediaShelf['serve']> = true;

describe('PDF 를 찍는 포트의 계약', () => {
	it('범위 요청과 상태·머리·바이트 흐름을 보존한다', async () => {
		expect([sameMedia, sameServe]).toEqual([true, true]);
		const body = new ReadableStream<Uint8Array>();
		const serve: ServeMedia = captureMedia(async (sha, range) => {
			expect([sha, range]).toEqual(['hash', 'bytes=1-2']);
			return new Response(body, { status: 206, headers: { 'content-range': 'bytes 1-2/4' } });
		});
		const response = await serve('hash', 'bytes=1-2');
		expect(response.status).toBe(206);
		expect(response.headers['content-range']).toBe('bytes 1-2/4');
		expect(response.body).toBe(body);
		await body.cancel();
	});

	it('stage-build 와 capture 가 적은 찍을 것, 찍은 결과, 엔진 이름의 꼴이 같다', () => {
		expect([sameInput, sameResult, sameEngine]).toEqual([true, true, true]);
	});
});

it('그림의 세대와 서명, 정지 자리 번호와 캔버스가 맞고 미리보기는 선택한 무대 입력과 같다', () => {
	const same: Same<Awaited<ReturnType<ReadThumbnail>>, ThumbnailSourceJson> = true;
	expect(same).toBe(true);
	const preview: PreviewDeck = previewDeck;
	const expand: ExpandThumbnail = (deck) => expandDeck(deck, { scenes: [] });
	for (const props of [null, [], 1, { title: '장면' }]) {
		const { input } = loadMessage(1, { id: 'title', js: '', css: [], preview: props }, {});
		const plan = expand(preview('title', 2, props));
		expect(plan).toMatchObject({
			canvas: { w: input.canvas.width, h: input.canvas.height },
			segments: [{ scene: 'title', sceneVersion: 2, seed: input.seed, props: input.props }],
			stops: [{ progress: input.progress, at: input.time, pageFrame: null }]
		});
	}
});

it('장면 썸네일 덱은 기본 멈춤점으로 그리며 파일의 등장 번호는 그대로 둔다', () => {
	const preview: PreviewDeck = previewDeck;
	const props = { boxes: [{ role: 'title', show: 2 }] };
	const plan = expandDeck(preview('card', 1, props, [0.17, 0.83, 1]), { scenes: [] });
	if ('errors' in plan) throw new Error(JSON.stringify(plan.errors));
	expect(plan.stops.map((stop) => stop.progress)).toEqual([0, 0.17, 0.83, 1]);
	expect(plan.segments[0]?.props).toEqual({ boxes: [{ role: 'title', show: 2 }] });
});
