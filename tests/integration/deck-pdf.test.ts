/** 덱 목록에서 받을 때 만드는 파일. 실제 빌더로 예제 내용의 사본을 한 번 빌드하고 PDF 를 찍는 일은 가짜에 맡긴다. 실제 브라우저로 찍은 PDF 는 e2e 가 본다. */
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { openPdfDeck } from '../../src/apps/open-deck.server.ts';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import * as processes from '../../src/platform/child-json.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, createDeckExport, createDeckPrint, type BuiltGenerationJson, type PdfRequestJson, type PdfResultJson } from '../../src/slices/stage-build/index.server.ts';
import { handoutGrid } from '../../src/slices/deck-catalog/index.server.ts';
import { deckIdIssue } from '../../src/slices/deck-editing/index.server.ts';
import { withBakeLock } from '../../src/slices/stage-build/bake-output.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB, copyExampleContent, quietLog, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const PDF = new TextEncoder().encode('%PDF-1.7 fake\n');
const made: PdfResultJson = { ok: true, pdf: PDF, pages: 4 };
const cleanups: (() => Promise<void>)[] = [];
let contentRoot = '';
let built: Awaited<ReturnType<typeof buildGeneration>>;

beforeAll(async () => {
	const [content, cache] = await Promise.all([copyExampleContent(), tempDir('ph-deck-pdf-')]);
	cleanups.push(content.cleanup, cache.cleanup);
	contentRoot = content.root;
	built = await buildGeneration({ hubRoot: HUB, contentRoot, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
}, 300_000);
afterAll(async () => {
	for (const cleanup of cleanups) await cleanup();
});
beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	return () => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
	};
});

/**
 * 찍는 일을 capture 에 맡긴 허브. download 는 라이브와 실험의 내보내기이고 pdf 는 그것으로 라이브의 PDF 를 받는다. asked 는 찍는 일이 받은 요청들,
 * opened 는 연 덱들이다. ready 가 false 면 허브가 아직 아무것도 빌드하지 못한 때다. 덱은 turn 이 끝난 뒤에 읽고, 여는 일은 opening 이 끝나야 끝난다
 */
function pdfs(capture: (signal: AbortSignal) => Promise<PdfResultJson> = async () => made, ready = true, turn = async () => {}, opening = async () => {}) {
	const asked: PdfRequestJson[] = [];
	const opened: string[] = [];
	const read = async <T>(use: (snapshot: { generation: BuiltGenerationJson | null; lastBuild: null }, root: string) => Promise<T>): Promise<T> => {
		await turn();
		if (!built.ok) throw new Error('예제를 빌드하지 못했다');
		return use({ generation: ready ? built : null, lastBuild: null }, contentRoot);
	};
	const make = createDeckPrint({
		hubRoot: HUB, expandDeck, handoutGrid, engine: 'chromium',
		openDeck: async (o) => {
			opened.push(o.id);
			await opening();
			return openPdfDeck(o, openMediaShelf({ contentRoot: o.contentRoot, hubRoot: HUB }, { readCheckout }));
		},
		readCopy: async () => undefined,
		capturePng: async (o) => {
			asked.push(o);
			return { ok: true, png: new Uint8Array([1]) };
		},
		capturePdf: (o, signal) => {
			asked.push(o);
			return capture(signal);
		}
	});
	const download = createDeckExport({ hubRoot: HUB, deckIdIssue, print: make, live: read, workspace: () => read });
	const pdf = (id = 'demo', pages: 'slide' | 'stop' = 'slide', signal?: AbortSignal) => download(ask({ format: 'pdf', pages }, { signal }), id);
	return { make, download, pdf, read, asked, opened };
}

const ask = (body: unknown, { type = 'application/json', signal }: { type?: string; signal?: AbortSignal } = {}) => new Request('http://hub/decks/demo/export', {
	method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body), signal
});
const unread = async (): Promise<never> => { throw new Error('다른 곳의 덱을 읽었다'); };

it('지금 저장된 덱을 고른 단위로 찍어 덱의 이름이 붙은 파일로 내려준다', async () => {
	const { pdf, asked } = pdfs();
	const answer = await pdf();
	expect(answer.status).toBe(200);
	expect(Object.fromEntries(answer.headers)).toMatchObject({
		'content-disposition': 'attachment; filename="demo.pdf"', 'content-length': String(PDF.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'
	});
	expect(new Uint8Array(await answer.arrayBuffer())).toEqual(PDF);
	expect((await pdf('demo', 'stop')).status).toBe(200);
	// demo 의 정지 자리 아홉은 1·1·1·1·2·3·4·4·4번 슬라이드다. 슬라이드마다 마지막 자리만 찍는다
	expect(asked.map(({ path }) => path)).toEqual([{ stops: 9, indices: [3, 4, 5, 8] }, null]);
	expect(asked[0]).toMatchObject({ title: '작은 규칙이 만드는 무늬', engine: 'chromium', contentRoot, hubRoot: HUB });
});

it('PDF를 찍을 덱의 활성 누락이 창에서 본 것과 다르면 장 번호와 구간, 장면을 다시 알린다', async () => {
	const first = { id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
	const inactive = { ...first, takes: [
		{ id: 'one', name: '처음', use: true }, { ...first, id: 'two', name: '지난 모습', scene: 'hidden-card' }
	] };
	const id = 'warned';
	const deck = (scene: string) => deckJson({ id, title: '알림', segments: [inactive, { ...first, id: 'b', scene }] });
	await putDeck(contentRoot, id, deck('missing-card'));
	const { download, asked, pdf } = pdfs();
	const current = { number: 2, segment: 'b', scene: 'missing-card' };
	const get = (missing: unknown, workspace?: string) => download(ask({ format: 'pdf', pages: 'slide', missing }), id, workspace);
	for (const before of [[], [{ ...current, number: 1 }], [{ ...current, segment: 'c' }], [{ ...current, scene: 'other' }]]) {
		const answer = await get(before);
		expect(answer.status).toBe(409);
		expect(await answer.json()).toEqual({ missing: [current] });
	}
	expect((await get([{ number: 2 }])).status).toBe(400);
	expect((await get([], 'lab')).status).toBe(409);
	expect(asked).toHaveLength(0);
	expect((await get([current], 'lab')).status).toBe(200);
	// 목록을 보내지 않는 기존 호출은 그대로 찍는다. 복원한 뒤에는 쓰지 않는 버전만 빠져 있다.
	expect((await pdf(id)).status).toBe(200);
	await putDeck(contentRoot, id, deck('title'));
	expect((await get([current])).status).toBe(200);
	expect((await get([])).status).toBe(200);
	expect(asked).toHaveLength(4);
});

it('실험의 PDF 는 실험에서 덱을 읽는다. 찍는 동안에는 라이브의 PDF 도 실험의 HTML 도 만들지 않는다', async () => {
	const release = Promise.withResolvers<PdfResultJson>();
	const bake = vi.spyOn(processes, 'runJsonChild');
	const { make, read, asked } = pdfs(() => release.promise);
	const download = createDeckExport({
		hubRoot: HUB, deckIdIssue, print: make, live: unread,
		workspace: (name) => {
			expect(name).toBe('lab');
			return read;
		}
	});
	const pending = download(ask({ format: 'pdf', pages: 'stop' }, { type: 'application/json; charset=utf-8' }), 'demo', 'lab');
	try {
		await expect.poll(() => asked.length).toBe(1);
		expect(asked[0]?.path).toBeNull();
		expect((await download(ask({ format: 'pdf', pages: 'slide' }), 'demo')).status).toBe(429);
		for (const format of ['html', 'zip']) expect((await download(ask({ format, notes: true }), 'demo', 'lab')).status, format).toBe(429);
		expect(bake).not.toHaveBeenCalled();
	} finally {
		release.resolve(made);
	}
	expect((await pending).status).toBe(200);
});

it('형식과 그 형식의 선택을 JSON 으로 적지 않은 요청과, 라이브의 HTML·ZIP 은 만들지 않는다', async () => {
	const { make, read, asked } = pdfs();
	const download = createDeckExport({ hubRoot: HUB, deckIdIssue, print: make, live: read, workspace: () => unread });
	expect((await download(ask({ format: 'pdf', pages: 'slide' }), 'demo')).status).toBe(200);
	for (const body of [
		'', '{', null, {}, { format: 'pdf' }, { format: 'pdf', pages: 'beat' }, { format: 'pdf', pages: 'slide', engine: 'webkit' }, { format: 'pdf', pages: 'slide', notes: true },
		{ format: 'pdf', pages: { paper: 'A4', perPage: 5, ruled: true } },
		{ format: 'pdf', pages: { paper: 'A3', perPage: 4, ruled: true } },
		{ format: 'pdf', pages: { paper: 'Letter', perPage: 3, ruled: true }, notes: true },
		{ format: 'html' }, { format: 'docx', notes: true }
	]) {
		for (const workspace of [undefined, 'lab']) expect((await download(ask(body), 'demo', workspace)).status, JSON.stringify(body)).toBe(400);
	}
	expect((await download(ask({ format: 'pdf', pages: 'slide' }, { type: 'text/plain' }), 'demo')).status).toBe(400);
	for (const format of ['html', 'zip']) expect((await download(ask({ format, notes: true }), 'demo')).status, format).toBe(400);
	for (const id of ['', '..', '../demo', '--out']) expect((await download(ask({ format: 'zip', notes: true }), id, 'lab')).status, id).toBe(400);
	expect(asked).toHaveLength(1);
});

it('라이브의 자동 굽기가 캐시를 쥐고 있어도 실험의 HTML 과 ZIP 을 만들고, 고르면 노트를 뺀다. ZIP 을 만들 때 HTML 을 굽지 않는다', async () => {
	const bake = vi.spyOn(processes, 'runJsonChild');
	const { download } = pdfs();
	const cache = await tempDir('ph-export-cache-');
	cleanups.push(cache.cleanup);
	vi.stubEnv('HUB_CACHE_DIR', cache.dir);
	await withBakeLock(cache.dir, [], async () => {
		for (const format of ['html', 'zip']) {
			for (const notes of [true, false]) {
				const answer = await download(ask({ format, notes }), 'demo', 'lab');
				expect([answer.status, answer.headers.get('content-disposition')]).toEqual([200, `attachment; filename="demo.${format}"`]);
				const bytes = new Uint8Array(await answer.arrayBuffer());
				const html = new TextDecoder().decode(format === 'zip' ? unzipSync(bytes)['index.html'] : bytes);
				expect([/"notes":"/.test(html), html.includes('작은 규칙이 만드는 무늬')], `${format} ${notes}`).toEqual([notes, true]);
				// 영상이 HTML 한 파일에 들어가지 않을 만큼 큰 덱도 ZIP 으로는 받을 수 있어야 한다
				expect(bake.mock.lastCall?.[0].args.join(' ')).toContain(`--mode ${format === 'zip' ? 'folder' : 'inline'} `);
			}
		}
	}, () => { throw new Error('시험의 캐시를 쥐지 못했다'); });
}, 90_000);

it('실험의 굽기를 끊으면 굽던 프로세스가 모두 끝난 뒤에 자리를 비우고, 차례를 기다리다 끊은 덱은 굽지 않는다', async () => {
	const ended = Promise.withResolvers<void>();
	const bake = vi.spyOn(processes, 'runJsonChild').mockImplementation(async () => {
		await ended.promise;
		return { ok: false, message: '멈추라는 신호를 받았다', lingering: null };
	});
	/** 덱을 읽을 차례를 기다린 요청의 수와, 그 차례 */
	let reads = 0;
	const turns: PromiseWithResolvers<void>[] = [];
	const { download, pdf } = pdfs(undefined, true, async () => {
		reads += 1;
		await turns[0]?.promise;
	});
	const baking = new AbortController();
	const left = download(ask({ format: 'html', notes: true }, { signal: baking.signal }), 'demo', 'lab');
	await expect.poll(() => bake.mock.calls.length).toBe(1);
	baking.abort();
	expect((await pdf()).status).toBe(429);
	ended.resolve();
	await left;
	expect((await pdf()).status).toBe(200);

	turns.push(Promise.withResolvers<void>());
	const before = reads;
	const waiting = new AbortController();
	const gone = download(ask({ format: 'zip', notes: true }, { signal: waiting.signal }), 'demo', 'lab');
	await expect.poll(() => reads).toBe(before + 1);
	waiting.abort();
	await gone;
	const next = pdf();
	await expect.poll(() => reads).toBe(before + 2);
	turns[0]?.resolve();
	expect((await next).status).toBe(200);
	expect(bake).toHaveBeenCalledOnce();
	expect(console.error).not.toHaveBeenCalled();
});

it('덱을 여는 중에 끊은 PDF 는 다 연 뒤에 자리를 비우고 찍지 않는다. 실험을 여는 일에도 끊은 신호가 간다', async () => {
	const opening = Promise.withResolvers<void>();
	const { make, read, opened, asked } = pdfs(undefined, true, undefined, () => opening.promise);
	const signals: AbortSignal[] = [];
	const download = createDeckExport({
		hubRoot: HUB, deckIdIssue, print: make, live: read,
		workspace: (_, signal) => {
			signals.push(signal);
			return read;
		}
	});
	const leaving = new AbortController();
	const left = download(ask({ format: 'pdf', pages: 'slide' }, { signal: leaving.signal }), 'demo', 'lab');
	await expect.poll(() => opened).toEqual(['demo']);
	leaving.abort();
	expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
	expect((await download(ask({ format: 'pdf', pages: 'slide' }), 'pages')).status).toBe(429);
	opening.resolve();
	await left;
	expect((await download(ask({ format: 'pdf', pages: 'slide' }), 'pages')).status).toBe(200);
	expect([opened, asked.length]).toEqual([['demo', 'pages'], 1]);
	expect(console.error).not.toHaveBeenCalled();
});

it('없는 덱과 아직 빌드하지 못한 허브에서는 찍지 않는다', async () => {
	const { make, read, pdf, asked } = pdfs();
	expect((await pdf('missing')).status).toBe(404);
	for (const id of ['', '..', '../demo', 'demo/deck.json', 'DEMO', '__proto__']) expect((await make(id, { format: 'pdf', pages: 'slide' }, new AbortController().signal, read)).status, id).toBe(404);
	const cold = pdfs(undefined, false);
	expect((await cold.pdf()).status).toBe(503);
	expect([...asked, ...cold.asked]).toEqual([]);
});

it('한 번에 하나만 찍는다. 찍는 동안 온 요청은 429이고, 끝나거나 실패한 뒤에는 다시 찍는다', async () => {
	const waiting: PromiseWithResolvers<PdfResultJson>[] = [];
	const { pdf, asked, download } = pdfs(() => {
		const next = Promise.withResolvers<PdfResultJson>();
		waiting.push(next);
		return next.promise;
	});
	const first = pdf();
	expect((await pdf('pages')).status).toBe(429);
	const slide = ask({ format: 'png', segment: 'a', beat: 0, generation: '0'.repeat(16), source: { copy: '0'.repeat(64) } });
	expect((await download(slide, 'pages', 'draft')).status).toBe(429);
	await expect.poll(() => waiting.length).toBe(1);
	waiting[0]?.reject(new Error('브라우저를 띄우지 못했다: /비밀/경로'));
	const failed = await first;
	expect(failed.status).toBe(503);
	expect(await failed.text()).not.toContain('비밀');
	const second = pdf();
	await expect.poll(() => waiting.length).toBe(2);
	waiting[1]?.resolve(made);
	expect((await second).status).toBe(200);
	expect(asked).toHaveLength(2);
});

it('읽지 못한 그림이나 글꼴이 있으면 몇 번째 장면인지 알리고 파일을 내려주지 않는다', async () => {
	for (const [stop, words] of [[3, '1번 슬라이드의 4번째 장면'], [4, '2번 슬라이드의 그림'], [7, '4번 슬라이드의 2번째 장면'], [null, '덱을 열지 못해']] as const) {
		const { pdf } = pdfs(async () => ({ ok: false, stop, message: 'ready-timeout' }));
		const answer = await pdf('demo', stop === 7 ? 'stop' : 'slide');
		expect([answer.status, answer.headers.get('content-disposition')]).toEqual([409, null]);
		expect(await answer.text()).toContain(words);
	}
});

it.each([
	[4, 'board-rules', '1번 슬라이드의 4번째 장면'],
	[5, 'board-life', '4번 슬라이드의 1번째 장면'],
	[7, 'board-life', '4번 슬라이드의 2번째 장면'],
	[7, 'unknown', '4번 슬라이드의 2번째 장면']
] as const)('정지 자리 %i에서 미리 그리는 구간 %s의 실패를 구별한다', async (stop, segmentId, words) => {
	const { pdf } = pdfs(async () => ({ ok: false, stop, segmentId, message: 'ready-failed' }));
	const answer = await pdf('demo', 'stop');
	expect(answer.status).toBe(409);
	expect(await answer.text()).toContain(words);
});

it('받는 쪽이 끊으면 찍기를 그만두고, 곧바로 다음 PDF 를 찍는다', async () => {
	const stopped = vi.fn();
	const entered = Promise.withResolvers<void>();
	const { pdf } = pdfs((signal) => new Promise((resolve, reject) => {
		if (stopped.mock.calls.length > 0) resolve(made);
		signal.addEventListener('abort', () => { stopped(); reject(signal.reason); });
		entered.resolve();
	}));
	const leaving = new AbortController();
	const left = pdf('demo', 'slide', leaving.signal);
	await entered.promise;
	leaving.abort();
	await left;
	expect(stopped).toHaveBeenCalledOnce();
	expect(console.error).not.toHaveBeenCalled();
	expect((await pdf()).status).toBe(200);
});

it('덱을 읽을 차례를 기다리는 동안 끊어도 자리를 바로 비우고, 그 덱은 읽지도 찍지도 않는다', async () => {
	const turns: PromiseWithResolvers<void>[] = [];
	const { pdf, asked, opened } = pdfs(undefined, true, () => {
		const next = Promise.withResolvers<void>();
		turns.push(next);
		return next.promise;
	});
	const leaving = new AbortController();
	const left = pdf('demo', 'slide', leaving.signal);
	await expect.poll(() => turns.length).toBe(1);
	leaving.abort();
	await left;
	const next = pdf('pages', 'stop');
	await expect.poll(() => turns.length).toBe(2);
	for (const turn of turns) turn.resolve();
	expect((await next).status).toBe(200);
	expect(opened).toEqual(['pages']);
	expect(asked.map(({ path }) => path)).toEqual([null]);
	expect(console.error).not.toHaveBeenCalled();
});

it('제외 뒤에 있는 누락 장면과 촬영 실패도 파일 번호로 알린다', async () => {
	const id = 'with-skip';
	const first = { id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
	await putDeck(contentRoot, id, deckJson({ id, title: '번호', segments: [
		{ ...first, skip: true }, { ...first, id: 'b', scene: 'missing-card' }
	] }));
	const { download, pdf } = pdfs(async () => ({ ok: false, stop: 0, message: 'ready-timeout' }));
	const answer = await download(ask({ format: 'pdf', pages: 'slide', missing: [] }), id);
	expect.soft(await answer.json()).toEqual({ missing: [{ number: 2, segment: 'b', scene: 'missing-card' }] });
	expect(await (await pdf(id)).text()).toContain('2번 슬라이드');
});

it('PNG는 제외 뒤의 자리 하나만 찍고 파일에는 원래 번호를 쓴다. 다른 판과 범위 밖 장면은 거절한다', async () => {
	if (!built.ok) throw new Error('예제를 빌드하지 못했다');
	const id = 'picture';
	const title = { id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
	await putDeck(contentRoot, id, deckJson({ id, title: '번호', segments: [
		{ ...title, skip: true }, { ...title, id: 'b', beats: [{ at: 0.5 }, { at: 1 }] }, { ...title, id: 'c' }
	] }));
	const { tag } = await openPdfDeck({ contentRoot, id, scenes: { scenes: [] } }, openMediaShelf({ contentRoot, hubRoot: HUB }, { readCheckout }));
	const { download, asked } = pdfs();
	const wanted = { format: 'png', generation: built.manifest.id, source: { tag }, segment: 'b', beat: 1 };
	for (const change of [
		{ segment: 'a' }, { beat: 3 }, { generation: '0'.repeat(16) }, { source: { tag: '"' + '0'.repeat(64) + '"' } }, { source: { copy: '0'.repeat(64) } }
	]) {
		const response = await download(ask({ ...wanted, ...change }), id);
		expect(response.status).toBe(409);
		expect(response.headers.has('content-disposition')).toBe(false);
	}
	for (const change of [{ beat: -1 }, { source: {} }, { source: { tag, copy: '0'.repeat(64) } }, { scale: 3 }]) {
		expect((await download(ask({ ...wanted, ...change }), id)).status).toBe(400);
	}
	expect(asked).toHaveLength(0);
	const answer = await download(ask(wanted), id);
	expect(answer.headers.get('content-disposition')).toBe('attachment; filename="picture-2-2.png"');
	expect(asked.map(({ path }) => path)).toEqual([{ stops: 4, indices: [1] }]);
});

it('발표 구성과 제외 뒤의 표시 번호를 유지하고 고른 구간의 자리만 찍는다', async () => {
	const { download, asked, pdf } = pdfs();
	const id = 'range';
	const segments = ['a', 'b', 'c', 'd'].map((key) => ({
		id: key, scene: 'title', sceneVersion: 1, seed: 1, props: { title: key },
		beats: key === 'c' ? [{ at: 0.5 }, { at: 1 }] : [], ...(key === 'b' && { skip: true })
	}));
	const deck = { ...JSON.parse(deckJson({ id, title: '차례', segments })), firstPage: 11, runs: [{ id: 'short', name: '요약', segments: ['d', 'b', 'c'] }] };
	await putDeck(contentRoot, id, JSON.stringify(deck));
	const preview = await download(new Request('http://hub/decks/range/export?run=short'), id, 'lab');
	expect(preview.status).toBe(200);
	const { tag, generation, slides } = await preview.json();
	expect(slides).toEqual([{ id: 'd', number: 11, title: 'd', stops: 1 }, { id: 'c', number: 12, title: 'c', stops: 3 }]);
	const get = (ids: string[], pages = 'slide') => download(ask({ format: 'pdf', pages, range: { run: 'short', tag, generation, ids } }), id, 'lab');
	expect((await get([])).status).toBe(400);
	expect((await get(['b'])).status).toBe(409);
	expect((await get(['c'])).status).toBe(200);
	expect((await get(['c', 'c'], 'stop')).status).toBe(200);
	expect((await get(['c', 'd'])).status).toBe(200);
	expect((await pdf(id)).status).toBe(200);
	for (const changed of [
		{ ...deck, segments: segments.slice(1) },
		{ ...deck, runs: [{ id: 'short', name: '요약', segments: ['c', 'd'] }] },
		{ ...deck, segments: segments.map(row => row.id === 'd' ? { ...row, skip: true } : row) }
	]) {
		await putDeck(contentRoot, id, JSON.stringify(changed));
		expect((await get(['c'])).status).toBe(409);
	}
	await putDeck(contentRoot, id, JSON.stringify({ ...deck, firstPage: undefined }));
	const reordered = await download(new Request('http://hub/decks/range/export?run=short'), id);
	expect((await reordered.json()).slides).toMatchObject([{ id: 'd', number: 1 }, { id: 'c', number: 2 }]);
	expect(asked.map(({ path }) => path)).toEqual([
		{ stops: 4, indices: [3] }, { stops: 4, indices: [1, 2, 3] }, { stops: 4, indices: [0, 3] }, { stops: 5, indices: [0, 3, 4] }
	]);
});

it('발표 주소에 다 담기지 않는 긴 구성에서도 PDF는 전체 순서를 쓰고 PNG는 원래 순서를 쓴다', async () => {
	if (!built.ok) throw new Error('예제를 빌드하지 못했다');
	const { download, asked } = pdfs();
	const id = 'many';
	const segments = Array.from({ length: 200 }, (_, index) => ({
		id: 'section-' + 'a'.repeat(35) + index, scene: 'title', sceneVersion: 1, seed: 1, props: { title: '시작' }, beats: []
	}));
	const order = segments.map(row => row.id).reverse();
	const deck = { ...JSON.parse(deckJson({ id, title: '긴 구성', segments })), runs: [{ id: 'long', name: '역순', segments: order }] };
	await putDeck(contentRoot, id, JSON.stringify(deck));
	const preview = await download(new Request('http://hub/decks/many/export?run=long'), id);
	expect(preview.status).toBe(200);
	const { tag, generation, slides } = await preview.json();
	expect(slides).toHaveLength(order.length);
	expect(slides[0].id).toBe(order[0]);
	const range = { tag, generation, run: 'long', ids: [order[0]] };
	expect((await download(ask({ format: 'pdf', pages: 'slide', range }), id)).status).toBe(200);
	expect((await download(ask({ format: 'png', generation, source: { tag }, segment: order[0], beat: 0 }), id)).status).toBe(200);
	expect(asked.map(row => row.path?.indices)).toEqual([[0], [199]]);
});

it('발표 구성으로 굽는 파일은 같은 판에서만 만들고 라이브와 실험 모두 범위 밖 장을 빼고 굽는다', async () => {
	const { download } = pdfs();
	const id = 'picked';
	const segments = ['left', 'right'].map(key => ({
		id: key, scene: 'title', sceneVersion: 1, seed: 1, props: { title: 'TITLE-' + key }, notes: 'NOTE-' + key, beats: []
	}));
	const deck = { ...JSON.parse(deckJson({ id, title: '한 장', segments })), runs: [{ id: 'one', name: '오른쪽', segments: ['right'] }] };
	await putDeck(contentRoot, id, JSON.stringify(deck));
	const preview = await download(new Request('http://hub/decks/picked/export?run=one'), id);
	const { tag, generation } = await preview.json();
	const selection = { tag, generation, run: 'one' };
	for (const format of ['html', 'zip']) {
		const bake = (choice: typeof selection, workspace?: string) => download(ask({ format, notes: false, selection: choice }), id, workspace);
		expect((await bake({ ...selection, run: '' })).status).toBe(400);
		expect((await bake({ ...selection, generation: '0'.repeat(16) })).status).toBe(409);
		const response = await bake(selection, format === 'html' ? undefined : 'lab');
		expect(response.status).toBe(200);
		const bytes = new Uint8Array(await response.arrayBuffer());
		const html = new TextDecoder().decode(format === 'zip' ? unzipSync(bytes)['index.html'] : bytes);
		expect([html.includes('TITLE-right'), html.includes('TITLE-left'), html.includes('NOTE-right')]).toEqual([true, false, false]);
	}
	await putDeck(contentRoot, id, JSON.stringify({ ...deck, runs: undefined }));
	for (const format of ['html', 'zip', 'pdf']) {
		const options = format === 'pdf' ? { pages: 'slide' } : { notes: true };
		expect((await download(ask({ format, ...options, selection }), id)).status).toBe(409);
	}
}, 180_000);

it('대본만 고른 장의 노트를 받고 촬영할 플레이어와 미리보기에는 노트가 없다', async () => {
	const id = 'speaking';
	const segments = ['a', 'b', 'c'].map(id => ({
		id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [{ at: 1, notes: 'BEAT-' + id }],
		notes: 'PRIVATE-' + id, ...(id === 'b' && { skip: true })
	}));
	await putDeck(contentRoot, id, deckJson({ id, title: '발표', segments }));
	const { download, asked, pdf } = pdfs();
	const preview = await download(new Request('http://hub/decks/speaking/export'), id);
	const raw = await preview.text();
	expect(raw).not.toMatch(/PRIVATE-|BEAT-/);
	const { tag, generation } = JSON.parse(raw);
	const pages = { mode: 'script', paper: 'A4', notes: 'all' };
	const range = { run: '', tag, generation, ids: ['c'] };
	for (const bad of [{ ...pages, notes: undefined }, { ...pages, mode: undefined }, { ...pages, perPage: 2 }, 'script']) {
		expect((await download(ask({ format: 'pdf', pages: bad }), id)).status).toBe(400);
	}
	const answer = await download(ask({ format: 'pdf', pages, range }), id);
	expect(answer.status).toBe(200);
	expect(answer.headers.get('content-disposition')).toContain('speaking-script.pdf');
	expect(asked[0].path?.indices).toEqual([3]);
	expect(JSON.stringify(asked[0])).toContain('PRIVATE-c');
	expect(JSON.stringify(asked[0])).not.toMatch(/PRIVATE-[ab]|BEAT-[ab]/);
	for (const mode of ['slide', 'stop'] as const) expect((await pdf(id, mode)).status).toBe(200);
	for (const request of asked) expect(request.document).not.toMatch(/PRIVATE-|BEAT-/);
	expect(JSON.stringify(asked.slice(1))).not.toMatch(/PRIVATE-|BEAT-/);
});
