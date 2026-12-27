/** 허브가 요청을 받을 때 찍어 주는 PDF. 실제 빌더로 예제 내용의 사본을 한 번 빌드하고 찍는 일은 가짜에 맡긴다. 실제 브라우저로 찍은 PDF 는 e2e 가 본다. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { openPrintDeck } from '../../src/apps/cli/print-deck.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, createDeckExport, createDeckPdf, type PdfRequestJson, type PdfResultJson } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB, copyExampleContent, quietLog, tempDir } from '../helpers/build.ts';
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
	return () => { vi.restoreAllMocks(); };
});

/** 찍는 일을 capture 에 맡긴 함수와, 그 함수가 받은 요청들(asked), 연 덱들(opened). ready 가 false 면 허브가 아직 아무것도 빌드하지 못한 때다. 덱은 turn 이 끝난 뒤에 읽는다 */
function pdfs(capture: (signal: AbortSignal) => Promise<PdfResultJson> = async () => made, ready = true, turn = async () => {}) {
	const asked: PdfRequestJson[] = [];
	const opened: string[] = [];
	const pdf = createDeckPdf({
		hubRoot: HUB, expandDeck,
		read: async (use) => {
			await turn();
			if (!built.ok) throw new Error('예제를 빌드하지 못했다');
			return use({ generation: ready ? built : null, lastBuild: null }, contentRoot);
		},
		openDeck: (o) => {
			opened.push(o.id);
			return openPrintDeck({ ...o, hubRoot: HUB });
		},
		capturePdf: (o, signal) => {
			asked.push(o);
			return capture(signal);
		}
	});
	return { pdf, asked, opened };
}

const ask = (body: string, { type = 'application/json', signal }: { type?: string; signal?: AbortSignal } = {}) =>
	new Request('http://hub/decks/demo/pdf', { method: 'POST', headers: { 'content-type': type }, body, ...(signal && { signal }) });
const bySlide = JSON.stringify({ pages: 'slide' });
const byStop = JSON.stringify({ pages: 'stop' });

it('지금 저장된 덱을 고른 단위로 찍어 덱의 이름이 붙은 파일로 내려준다', async () => {
	const { pdf, asked } = pdfs();
	const answer = await pdf(ask(bySlide), 'demo');
	expect(answer.status).toBe(200);
	expect(Object.fromEntries(answer.headers)).toMatchObject({
		'content-disposition': 'attachment; filename="demo.pdf"', 'content-length': String(PDF.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'
	});
	expect(new Uint8Array(await answer.arrayBuffer())).toEqual(PDF);
	expect((await pdf(ask(byStop, { type: 'application/json; charset=utf-8' }), 'demo')).status).toBe(200);
	// demo 의 정지 자리 아홉은 1·1·1·1·2·3·4·4·4번 슬라이드다. 슬라이드마다 마지막 자리만 찍는다
	expect(asked.map(({ path }) => path)).toEqual([{ stops: 9, indices: [3, 4, 5, 8] }, null]);
	expect(asked[0]).toMatchObject({ title: '작은 규칙이 만드는 무늬', engine: 'chromium', contentRoot, hubRoot: HUB });
});

it('실험의 내보내기는 실험에서 덱을 읽고 라이브의 오프라인 파일 창과 PDF 촬영 차례를 공유한다', async () => {
	const release = Promise.withResolvers<PdfResultJson>();
	const { pdf, asked } = pdfs(() => release.promise);
	const download = createDeckExport({
		hubRoot: HUB, deckIdIssue: () => null, engine: 'chromium', pdf,
		live: async () => { throw new Error('실험의 파일을 라이브에서 읽었다'); },
		workspace: async (name, use) => {
			expect(name).toBe('lab');
			if (!built.ok) throw new Error('예제를 빌드하지 못했다');
			return use({ generation: built, lastBuild: null }, contentRoot);
		}
	});
	const request = new Request('http://localhost/w/lab/decks/demo/export?format=pdf&pages=stop', {
		method: 'POST', headers: { 'x-hub-export': '1' }
	});
	const pending = download(request, 'demo', 'lab');
	try {
		await expect.poll(() => asked.length).toBe(1);
		expect(asked[0]?.path).toBeNull();
		expect((await pdf(ask(bySlide), 'demo')).status).toBe(429);
	} finally {
		release.resolve(made);
	}
	expect((await pending).status).toBe(200);
	expect((await pdf(ask(bySlide), 'demo')).status).toBe(200);
});

it('쪽을 나누는 단위를 JSON 으로 적지 않은 요청과 없는 덱, 아직 빌드하지 못한 허브에서는 찍지 않는다', async () => {
	const { pdf, asked } = pdfs();
	for (const body of ['', '{', 'null', '{}', '{"pages":"beat"}', '{"pages":"slide","engine":"webkit"}']) {
		expect((await pdf(ask(body), 'demo')).status, body).toBe(400);
	}
	expect((await pdf(ask(bySlide, { type: 'text/plain' }), 'demo')).status).toBe(400);
	for (const id of ['missing', '', '..', '../demo', 'demo/deck.json', 'DEMO', '__proto__']) {
		expect((await pdf(ask(bySlide), id)).status, id).toBe(404);
	}
	const cold = pdfs(undefined, false);
	expect((await cold.pdf(ask(bySlide), 'demo')).status).toBe(503);
	expect([...asked, ...cold.asked]).toEqual([]);
});

it('한 번에 하나만 찍는다. 찍는 동안 온 요청은 429이고, 끝나거나 실패한 뒤에는 다시 찍는다', async () => {
	const waiting: PromiseWithResolvers<PdfResultJson>[] = [];
	const { pdf, asked } = pdfs(() => {
		const next = Promise.withResolvers<PdfResultJson>();
		waiting.push(next);
		return next.promise;
	});
	const first = pdf(ask(bySlide), 'demo');
	expect((await pdf(ask(bySlide), 'pages')).status).toBe(429);
	await expect.poll(() => waiting.length).toBe(1);
	waiting[0]?.reject(new Error('브라우저를 띄우지 못했다: /비밀/경로'));
	const failed = await first;
	expect(failed.status).toBe(503);
	expect(await failed.text()).not.toContain('비밀');
	const second = pdf(ask(bySlide), 'demo');
	await expect.poll(() => waiting.length).toBe(2);
	waiting[1]?.resolve(made);
	expect((await second).status).toBe(200);
	expect(asked).toHaveLength(2);
});

it('읽지 못한 그림이나 글꼴이 있으면 몇 번째 장면인지 알리고 파일을 내려주지 않는다', async () => {
	for (const [stop, words] of [[3, '4번째 장면'], [null, '덱을 열지 못해']] as const) {
		const { pdf } = pdfs(async () => ({ ok: false, stop, message: 'ready-timeout' }));
		const answer = await pdf(ask(bySlide), 'demo');
		expect([answer.status, answer.headers.get('content-disposition')]).toEqual([409, null]);
		expect(await answer.text()).toContain(words);
	}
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
	const left = pdf(ask(bySlide, { signal: leaving.signal }), 'demo');
	await entered.promise;
	leaving.abort();
	await left;
	expect(stopped).toHaveBeenCalledOnce();
	expect(console.error).not.toHaveBeenCalled();
	expect((await pdf(ask(bySlide), 'demo')).status).toBe(200);
});

it('덱을 읽을 차례를 기다리는 동안 끊어도 자리를 바로 비우고, 그 덱은 읽지도 찍지도 않는다', async () => {
	const turns: PromiseWithResolvers<void>[] = [];
	const { pdf, asked, opened } = pdfs(undefined, true, () => {
		const next = Promise.withResolvers<void>();
		turns.push(next);
		return next.promise;
	});
	const leaving = new AbortController();
	const left = pdf(ask(bySlide, { signal: leaving.signal }), 'demo');
	await expect.poll(() => turns.length).toBe(1);
	leaving.abort();
	await left;
	const next = pdf(ask(byStop), 'pages');
	await expect.poll(() => turns.length).toBe(2);
	for (const turn of turns) turn.resolve();
	expect((await next).status).toBe(200);
	expect(opened).toEqual(['pages']);
	expect(asked.map(({ path }) => path)).toEqual([null]);
	expect(console.error).not.toHaveBeenCalled();
});
