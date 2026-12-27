import { getEventListeners } from 'node:events';
import { readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { PNG } from 'pngjs';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ServeMedia } from '../../src/slices/capture/ports.ts';
import { thumbnailCache } from '../../src/slices/capture/thumbnail-cache.server.ts';
import { createThumbnails } from '../../src/slices/capture/thumbnails.server.ts';
import { tempDir } from '../helpers/build.ts';

// 실제 두 엔진의 픽셀은 thumbnails.spec.ts가 본다. 여기서는 촬영 도중 정확히 취소·변경·종료한다.
const { draw, close, withPage, version, running, executable } = vi.hoisted(() => ({
	draw: vi.fn(), close: vi.fn(), withPage: vi.fn(), version: vi.fn(), running: vi.fn(), executable: vi.fn()
}));
vi.mock('../../src/platform/capture-browser.server.ts', () => ({
	createCaptureBrowser: () => ({ version, withPage, close, running, executable })
}));
vi.mock('../../src/slices/capture/stops.server.ts', () => ({ captureScreens: draw }));
// 저장과 삭제 순서를 시험할 때만 한 번씩 가로챈다. 임시 파일과 재시도는 실제 캐시 폴더에서 확인한다.
vi.mock('node:fs/promises', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs/promises')>();
	return { ...fs, writeFile: vi.fn(fs.writeFile), rename: vi.fn(fs.rename), unlink: vi.fn(fs.unlink) };
});

const canvas = { w: 4, h: 3 };
const png = PNG.sync.write(new PNG({ width: canvas.w, height: canvas.h }));
const shot = { ok: true, shots: [{ png, findings: [], misnamed: [] }] };
const serveMedia = vi.fn<ServeMedia>();
const verifyMedia = vi.fn<(sha: string) => Promise<boolean>>();
let tmp: Awaited<ReturnType<typeof tempDir>>;
let pictures: ReturnType<typeof createThumbnails>;
const files = () => readdir(join(tmp.dir, 'thumbnails'));
const request = (signal?: AbortSignal) => new Request('http://example.invalid/', { signal });
/** 판이 달라 매체가 미정인 경우에도 세대와 서명은 재확인할 수 있다. */
const read = (key: string, cacheable = true) => async (document: boolean) => ({
	signature: key, cacheable, generation: 'one', dir: tmp.dir, index: 0, stops: 1, canvas, html: document ? 'ok' : null
});
const waitForRelease = () => {
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	draw.mockImplementationOnce(async () => {
		entered.resolve();
		await release.promise;
		return shot;
	});
	return { started: entered.promise, finish: release.resolve };
};

beforeEach(async () => {
	tmp = await tempDir('ph-picture-');
	pictures = createThumbnails({ cacheDir: tmp.dir, engine: 'chromium', serveMedia, verifyMedia });
	version.mockResolvedValue('chromium/1');
	running.mockReturnValue(false);
	executable.mockResolvedValue(null);
	draw.mockResolvedValue(shot);
});

afterEach(async () => {
	await pictures.close();
	await tmp.cleanup();
	vi.restoreAllMocks();
	vi.resetAllMocks();
});

/** 조회 자체를 끝내기 전에도 취소가 전달되는지 본다. 뒤늦게 거절할 수도 있다. */
function pausedRead() {
	const started = Promise.withResolvers<void>();
	const read = Promise.withResolvers<void>();
	return {
		entered: started.promise,
		wait: () => {
			started.resolve();
			return read.promise;
		},
		release: read.resolve,
		reject: () => read.reject(new Error('끝난 요청의 뒤늦은 거절'))
	};
}

const phases = ['첫 입력', '첫 입력 422', '브라우저 판', '문서', '저장 직전', '캐시 적중 뒤', '구판 매체'];
it.each(phases.flatMap((phase) => ['취소', '종료'].map((action) => ({ phase, action }))))(
	'$phase 조회 중 $action 하면 조회를 풀기 전에 409로 끝나고 다음 일을 시작하지 않는다',
	async ({ phase, action }) => {
		const pause = pausedRead();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const controller = new AbortController();
		const req = request(controller.signal);
		if (phase === '캐시 적중 뒤') {
			await pictures.serve(request(), read('one'));
			draw.mockClear();
			version.mockClear();
		}
		if (phase === '브라우저 판') version.mockImplementationOnce(async () => {
			await pause.wait();
			return 'chromium/1';
		});
		if (phase === '구판 매체') {
			serveMedia.mockImplementation(async () => ({ status: 200, headers: {}, body: new Response('0').body }));
			draw.mockImplementationOnce(async ({ url }: { url: string }) => {
				for (const digit of ['a', 'b']) {
					const res = await fetch(new URL('/media/' + digit.repeat(64), url));
					await res.arrayBuffer();
				}
				return shot;
			});
			verifyMedia.mockImplementation(async () => {
				await pause.wait();
				return true;
			});
		}
		let reads = 0;
		const pending = pictures.serve(req, async (document) => {
			reads++;
			if ((phase.startsWith('첫 입력') && reads === 1) || (phase === '문서' && document)
				|| (phase === '캐시 적중 뒤' && reads === 2) || (phase === '저장 직전' && reads === 3)) {
				await pause.wait();
				if (phase === '첫 입력 422') return { status: 422, message: '매체 없음' };
			}
			return read('one', phase !== '구판 매체')(document);
		});
		await pause.entered;
		if (action === '취소') controller.abort();
		const closing = action === '종료' ? pictures.close() : undefined;
		const early = await Promise.race([pending, setImmediate()]);
		const listeners = getEventListeners(req.signal, 'abort').length;
		// 저장 직전이라면 임시 파일을 걷어야 닫기가 끝난다.
		const closed = !closing || await Promise.race([closing.then(() => true), delay(500, false, { ref: false })]);
		if (phase === '캐시 적중 뒤' || phase === '저장 직전') pause.reject();
		else pause.release();
		const response = await pending;
		await pictures.close();
		await setImmediate();
		expect.soft(early).toBe(response);
		expect.soft(response.status).toBe(409);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect.soft(closed).toBe(true);
		expect.soft(listeners).toBe(0);
		expect(log).not.toHaveBeenCalled();
		if (phase.startsWith('첫 입력')) expect(version).not.toHaveBeenCalled();
		if (phase === '구판 매체') expect(verifyMedia).toHaveBeenCalledTimes(1);
		expect(draw).toHaveBeenCalledTimes(phase === '저장 직전' || phase === '구판 매체' ? 1 : 0);
		if (phase === '문서' || phase === '저장 직전') expect(await files()).toEqual([]);
	}
);

it('보류된 문서 둘을 취소하면 두 조회를 풀기 전에도 다음 요청이 촬영 자리를 얻는다', async () => {
	const blocked = ['a', 'b'].map((key) => {
		const pause = pausedRead();
		const controller = new AbortController();
		const pending = pictures.serve(request(controller.signal), async (document) => {
			if (document) await pause.wait();
			return read(key, false)(document);
		});
		return { pause, controller, pending };
	});
	await Promise.all(blocked.map(({ pause }) => pause.entered));
	let documents = 0;
	const next = pictures.serve(request(), (document) => {
		if (document) documents++;
		return read('next', false)(document);
	});
	await setImmediate();
	expect.soft(documents).toBe(0);
	for (const { controller } of blocked) controller.abort();
	await vi.waitFor(() => expect(documents).toBe(1));
	for (const { pause } of blocked) pause.reject();
	expect((await Promise.all(blocked.map(({ pending }) => pending))).map((r) => r.status)).toEqual([409, 409]);
	expect((await next).status).toBe(200);
	expect(draw).toHaveBeenCalledTimes(1);
});

it.each(['문서', '저장 직전'])('%s 조회를 보류한 요청을 취소하면 다른 대기자는 조회를 풀기 전에 그림을 받는다', async (phase) => {
	const pause = pausedRead();
	const controller = new AbortController();
	let checks = 0;
	const first = pictures.serve(request(controller.signal), async (document) => {
		if (++checks === (phase === '문서' ? 2 : 3)) await pause.wait();
		return read('same')(document);
	});
	const second = pictures.serve(request(), read('same'));
	await pause.entered;
	controller.abort();
	const early = await Promise.race([second, delay(500, null, { ref: false })]);
	pause.reject();
	const [cancelled, valid] = await Promise.all([first, second]);
	expect(early).toBe(valid);
	expect([cancelled.status, valid.status]).toEqual([409, 200]);
	expect(draw).toHaveBeenCalledTimes(1);
	expect(await files()).toHaveLength(1);
});

const changes = ['취소', '서명', '세대', '종료'].flatMap((action) => [true, false].map((cacheable) => ({ action, cacheable })));
it.each(changes)('촬영 중 $action 변경은 캐시와 임시 파일을 남기지 않는다 (재사용 $cacheable)', async ({ cacheable, action }) => {
	const { started, finish } = waitForRelease();
	const controller = new AbortController();
	let generation = 'one';
	let signature = 'first';
	const response = pictures.serve(request(controller.signal), async (document) => ({ ...await read(signature, cacheable)(document), generation }));
	await started;
	if (action === '취소') controller.abort();
	if (action === '세대') generation = 'two';
	if (action === '서명') signature = 'second';
	const closing = action === '종료' ? pictures.close() : undefined;
	finish();
	expect((await response).status).toBe(409);
	await closing;
	expect(cacheable ? await files() : await readdir(tmp.dir)).toEqual([]);
	if (action === '종료') {
		await pictures.close();
		expect(close).toHaveBeenCalledTimes(1);
		expect((await pictures.serve(request(), read('first'))).status).toBe(409);
	} else {
		expect((await pictures.serve(request(), read('first'))).headers.get('x-thumbnail-cache')).toBe('miss');
	}
});

it.each(['입력 변경', '취소', '종료'])('저장 직전 마지막 입력이 바뀌면 임시 파일을 걷되 취소와 종료는 먼저 답한다 (%s)', async (action) => {
	const cleanup = pausedRead();
	const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
	vi.mocked(unlink).mockImplementationOnce(async (file) => {
		await cleanup.wait();
		await fs.unlink(file);
	});
	let reads = 0;
	const controller = new AbortController();
	const pending = pictures.serve(request(controller.signal), (document) => read(++reads === 3 ? 'changed' : 'one')(document));
	await cleanup.entered;
	if (action === '취소') controller.abort();
	const closing = action === '종료' ? pictures.close() : undefined;
	const early = await Promise.race([pending, setImmediate()]);
	cleanup.release();
	const response = await pending;
	expect(early).toBe(action === '입력 변경' ? undefined : response);
	expect(response.status).toBe(409);
	await (closing ?? pictures.close());
	expect(await files()).toEqual([]);
});

it('매체가 미정이면 같은 서명의 기존 파일과 병렬 작업을 쓰지 않고 각각 새로 찍는다', async () => {
	const stored = await pictures.serve(request(), read('same'));
	const tag = stored.headers.get('etag');
	if (!tag) throw new Error('저장한 그림의 ETag가 없다');
	const responses = await Promise.all(Array.from({ length: 4 }, () =>
		pictures.serve(new Request(request(), { headers: { 'if-none-match': tag } }), read('same', false))
	));
	for (const response of responses) {
		expect(response.status).toBe(200);
		expect(response.headers.get('etag')).toBeNull();
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('x-thumbnail-cache')).toBe('bypass');
		expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
	}
	expect(draw).toHaveBeenCalledTimes(5);
	expect(await files()).toHaveLength(1);
});

it('판을 옮긴 촬영에서 본문을 보낸 매체만 범위별 중복을 빼고 다시 확인한다', async () => {
	const whole = 'a'.repeat(64);
	const partial = 'b'.repeat(64);
	const ignored = 'c'.repeat(64);
	serveMedia.mockImplementation(async (_, range) => ({
		status: range === 'bytes=9-' ? 416 : range ? 206 : 200,
		headers: {}, body: new Response('0').body
	}));
	verifyMedia.mockImplementation(async (sha) => sha !== partial);
	draw.mockImplementation(async ({ url }: { url: string }) => {
		const get = async (sha: string, options?: RequestInit) => {
			const response = await fetch(new URL('/media/' + sha, url), options);
			await response.arrayBuffer();
		};
		await get(ignored, { method: 'HEAD' });
		await get(ignored, { headers: { 'sec-purpose': 'prefetch' } });
		await get(ignored, { headers: { purpose: 'prefetch' } });
		await get(ignored, { headers: { range: 'bytes=9-' } });
		await get(whole);
		await get(whole, { headers: { range: 'bytes=0-0' } });
		await get(partial, { headers: { range: 'bytes=0-0' } });
		return shot;
	});
	expect((await pictures.serve(request(), read('same', false))).status).toBe(409);
	expect(verifyMedia.mock.calls).toEqual([[whole], [partial]]);
	verifyMedia.mockClear();
	expect((await pictures.serve(request(), read('same'))).status).toBe(200);
	expect(verifyMedia).not.toHaveBeenCalled();
});

it('같은 그림을 기다리는 둘 중 취소한 요청만 촬영이 끝나기 전에 409를 받는다', async () => {
	const { started, finish } = waitForRelease();
	const controller = new AbortController();
	const cancelled = request(controller.signal);
	const first = pictures.serve(cancelled, read('one'));
	const second = pictures.serve(request(), read('one'));
	await started;
	controller.abort();
	const early = await Promise.race([first, setImmediate()]);
	expect.soft(getEventListeners(cancelled.signal, 'abort')).toHaveLength(0);
	finish();
	const response = await first;
	expect(early).toBe(response);
	expect(response.status).toBe(409);
	expect((await second).status).toBe(200);
	expect(draw).toHaveBeenCalledTimes(1);
	expect(await files()).toHaveLength(1);
});

it('촬영 중 합류한 요청의 입력이 달라지면 저장 직전에 그 요청만 409로 끝낸다', async () => {
	const { started, finish } = waitForRelease();
	const first = pictures.serve(request(), read('one'));
	await started;
	let checks = 0;
	let beforePublish: string[] = [];
	const late = pictures.serve(request(), async (document) => {
		if (++checks === 1) return read('one')(document);
		beforePublish = await files();
		return read('two')(document);
	});
	await setImmediate();
	expect.soft(checks).toBe(1);
	finish();
	const [valid, changed] = await Promise.all([first, late]);
	expect([valid.status, changed.status]).toEqual([200, 409]);
	expect(checks).toBe(2);
	expect(beforePublish).toEqual([expect.stringMatching(/\.tmp$/)]);
	expect((await pictures.serve(request(), read('one'))).headers.get('x-thumbnail-cache')).toBe('hit');
	expect(draw).toHaveBeenCalledTimes(1);
});

it.each(['촬영 전', '저장 전'])('%s 작업 공간의 감시가 멈춰도 같은 그림을 기다리는 라이브 요청은 성공한다', async (when) => {
	const stopped = new Error('작업 공간의 감시가 멈췄습니다');
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	// 브라우저의 판을 파일에서 찾으면 두 요청 가운데 누가 먼저 끝날지 모른다. 작업 공간의 요청이 먼저 촬영을 열어야 한다.
	running.mockReturnValue(true);
	let checks = 0;
	const workspace = pictures.serve(request(), (document) => {
		// 감시가 곧바로 재개돼도 이미 실패한 요청에 다른 쪽의 결과를 주지 않는다.
		if (++checks === (when === '촬영 전' ? 2 : 3)) throw stopped;
		return read('same')(document);
	});
	const live = pictures.serve(request(), read('same'));
	const [failed, valid] = await Promise.all([workspace, live]);
	expect(failed.status).toBe(503);
	expect(failed.headers.get('cache-control')).toBe('no-store');
	expect(log).toHaveBeenCalledWith('썸네일 촬영 실패', stopped);
	expect(valid.status).toBe(200);
	expect(valid.headers.get('x-thumbnail-cache')).toBe('shared');
	expect(Buffer.from(await valid.arrayBuffer())).toEqual(png);
	expect((await pictures.serve(request(), read('same'))).headers.get('x-thumbnail-cache')).toBe('hit');
	expect(draw).toHaveBeenCalledTimes(1);
});

it('기다리는 작업 공간이 모두 실패하면 각 오류를 알리고 그림을 저장하지 않는다', async () => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	const errors = [new Error('첫째'), new Error('둘째')];
	const responses = await Promise.all(errors.map((error) => pictures.serve(request(), async (document) => {
		if (document) throw error;
		return read('same')(document);
	})));
	for (const response of responses) {
		expect(response.status).toBe(503);
		expect(response.headers.get('cache-control')).toBe('no-store');
	}
	for (const error of errors) expect(log).toHaveBeenCalledWith('썸네일 촬영 실패', error);
	expect(draw).not.toHaveBeenCalled();
	expect(await files()).toEqual([]);
});

const invalidated = ['감시 중단', '세대', '서명', '409'].flatMap((change) => ['앞', '뒤'].map((order) => ({ change, order })));
it.each(invalidated)('$order 요청의 $change 확인 뒤 마지막 유효 요청이 떠나면 촬영을 중단하고 각 원인을 보존한다', async ({ change, order }) => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	const stopped = new Error('감시 중단');
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const page = { close: vi.fn(async () => release.resolve()) };
	withPage.mockImplementationOnce((_, run) => run(page));
	draw.mockImplementationOnce((_, open) => open(canvas, async () => {
		started.resolve();
		await release.promise;
		throw new Error('촬영 페이지 닫힘');
	}));
	const controller = new AbortController();
	let checks = 0;
	const stale = request();
	/** 첫 조회 뒤에만 입력이 어긋난다. 뒤에 복구돼도 이미 바뀐 요청을 살리면 안 된다. */
	const workspace = () => pictures.serve(stale, (document) => {
		if (++checks !== 2) return read('same')(document);
		if (change === '감시 중단') throw stopped;
		if (change === '세대') return read('same')(document).then((input) => ({ ...input, generation: 'two' }));
		if (change === '서명') return read('changed')(document);
		return Promise.resolve({ status: 409, message: '세대가 바뀌었습니다.' });
	});
	/** 유효한 쪽은 촬영 도중 취소한다. */
	const live = () => pictures.serve(request(controller.signal), read('same'));
	const pending = order === '앞' ? [workspace(), live()] : [live(), workspace()].reverse();
	await started.promise;
	// 공유 촬영을 붙들어 둔 채로 무효 응답과 취소 리스너 정리가 끝나야 한다.
	const early = await Promise.race([pending[0], setImmediate()]);
	expect.soft(getEventListeners(stale.signal, 'abort')).toHaveLength(0);
	expect.soft(page.close).not.toHaveBeenCalled();
	controller.abort();
	// 중단이 빠진 회귀에서도 대기를 끝내고 두 응답을 검사한다.
	release.resolve();
	const [failed, cancelled] = await Promise.all(pending);
	expect(early).toBe(failed);
	expect.soft(page.close).toHaveBeenCalledTimes(1);
	expect.soft(failed?.status).toBe(change === '감시 중단' ? 503 : 409);
	expect(failed?.headers.get('cache-control')).toBe('no-store');
	expect(cancelled?.status).toBe(409);
	if (change === '감시 중단') expect(log).toHaveBeenCalledWith('썸네일 촬영 실패', stopped);
	else expect(log).not.toHaveBeenCalled();
	expect(await files()).toEqual([]);
});

it('한 번 어긋난 입력이 촬영 중 돌아와도 처음부터 유효했던 요청만 그림을 받는다', async () => {
	let reads = 0;
	const changed = pictures.serve(request(), (document) => read(++reads === 2 ? 'changed' : 'same')(document));
	const valid = pictures.serve(request(), read('same'));
	const responses = await Promise.all([changed, valid]);
	expect(responses.map((r) => r.status)).toEqual([409, 200]);
	expect(await files()).toHaveLength(1);
});

it('마지막 입력이 어긋나 대기자가 없어진 순간 같은 키로 온 새 요청은 따로 찍는다', async () => {
	const next = Promise.withResolvers<Response>();
	const first = pictures.serve(request(), (document) => {
		if (!document) return read('same')(false);
		// 마지막 요청을 걸러낸 뒤 작업 목록에서 지우기 전에 새 요청의 키가 정해진다.
		queueMicrotask(() => next.resolve(pictures.serve(request(), read('same'))));
		return read('changed')(true);
	});
	const [changed, valid] = await Promise.all([first, next.promise]);
	expect([changed.status, valid.status]).toEqual([409, 200]);
	expect(valid.headers.get('x-thumbnail-cache')).toBe('miss');
	expect(draw).toHaveBeenCalledTimes(1);
});

it('서로 다른 그림도 한꺼번에 둘까지만 찍고 취소한 대기 요청은 찍지 않는다', async () => {
	const a = waitForRelease();
	const b = waitForRelease();
	const first = pictures.serve(request(), read('one'));
	const second = pictures.serve(request(), read('two'));
	await Promise.all([a.started, b.started]);
	const controller = new AbortController();
	const third = pictures.serve(request(controller.signal), read('three'));
	let generation = 'old';
	const fourth = pictures.serve(request(), async (document) => ({ ...await read('four')(document), generation }));
	const fifth = pictures.serve(request(), read('four'));
	await new Promise((done) => setTimeout(done, 25));
	expect(draw).toHaveBeenCalledTimes(2);
	controller.abort();
	generation = 'new';
	expect((await third).status).toBe(409);
	a.finish();
	b.finish();
	expect((await Promise.all([first, second, fourth, fifth])).map((r) => r.status)).toEqual([200, 200, 409, 200]);
	expect(draw).toHaveBeenCalledTimes(3);
});

it('촬영 실패는 저장하지 않고 같은 요청을 다시 찍는다', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	draw.mockResolvedValueOnce({ ok: false, stop: 0, message: '실패' });
	const failed = await pictures.serve(request(), read('one'));
	expect(failed.status).toBe(503);
	expect(failed.headers.get('cache-control')).toBe('no-store');
	expect(await files()).toEqual([]);
	expect((await pictures.serve(request(), read('one'))).status).toBe(200);
	expect(draw).toHaveBeenCalledTimes(2);
});

it.each(['ENOSPC', 'EACCES'])('캐시 저장 중 %s 오류가 나면 공유 요청 모두 503을 받고 다음 요청은 다시 찍는다', async (code) => {
	const failure = Object.assign(new Error('그림 저장 실패'), { code });
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	if (code === 'ENOSPC') vi.mocked(writeFile).mockRejectedValueOnce(failure);
	else vi.mocked(rename).mockRejectedValueOnce(failure);
	const responses = await Promise.all([pictures.serve(request(), read('one')), pictures.serve(request(), read('one'))]);
	for (const response of responses) {
		expect(response.status).toBe(503);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('etag')).toBeNull();
		expect(await response.text()).not.toContain(code);
	}
	expect(log).toHaveBeenCalledWith('썸네일 촬영 실패', failure);
	expect(draw).toHaveBeenCalledTimes(1);
	expect(await files()).toEqual([]);
	const retry = await pictures.serve(request(), read('one'));
	expect(retry.status).toBe(200);
	expect(retry.headers.get('x-thumbnail-cache')).toBe('miss');
	expect(draw).toHaveBeenCalledTimes(2);
	expect(await files()).toHaveLength(1);
});

it('화면 없이 청해도 같은 캐시의 그림을 바이트로 주고, 기한을 넘기거나 그릴 수 없으면 null이다', async () => {
	expect(await pictures.take(read('one'), 60_000)).toEqual({ type: 'image/png', bytes: new Uint8Array(png) });
	expect((await pictures.serve(request(), read('one'))).headers.get('x-thumbnail-cache')).toBe('hit');
	expect(draw).toHaveBeenCalledOnce();
	expect(await pictures.take(async () => ({ status: 422, message: '매체 없음' }), 60_000)).toBeNull();
	const job = waitForRelease();
	const late = pictures.take(read('two'), 200);
	await job.started;
	expect(await late).toBeNull();
	job.finish();
});

it('마지막으로 읽은 순서와 재시작 때 복원한 순서대로 용량을 지킨다', async () => {
	const cache = thumbnailCache(tmp.dir, png.length * 2);
	const key = (id: string) => id.repeat(64);
	const save = (id: string) => cache.publish(key(id), png, async () => true);
	await save('a');
	await save('b');
	expect(await cache.read(key('a'), canvas)).toEqual(png);
	await save('c');
	expect(await cache.read(key('b'), canvas)).toBeNull();
	expect(await files()).toHaveLength(2);
	await utimes(join(tmp.dir, 'thumbnails', key('c') + '.png'), 1, 1);
	const restored = thumbnailCache(tmp.dir, png.length);
	expect(await restored.read(key('a'), canvas)).toEqual(png);
	expect(await restored.read(key('c'), canvas)).toBeNull();
	expect(await files()).toEqual([key('a') + '.png']);
});

it('초기화한 캐시 폴더가 사라져도 동시 게시가 폴더를 복구하고 새 그림으로 용량을 센다', async () => {
	const cache = thumbnailCache(tmp.dir, png.length * 2);
	const key = (id: string) => id.repeat(64);
	const save = (id: string) => cache.publish(key(id), png, async () => true);
	await save('a');
	await save('b');
	await rename(join(tmp.dir, 'thumbnails'), join(tmp.dir, 'old'));
	expect(await cache.read(key('a'), canvas)).toBeNull();
	expect(await Promise.all([save('c'), save('d')])).toEqual([true, true]);
	expect(await cache.read(key('c'), canvas)).toEqual(png);
	await save('e');
	expect((await files()).sort()).toEqual([key('c') + '.png', key('e') + '.png']);
	expect(await cache.read(key('e'), canvas)).toEqual(png);
});

/** 한 번 띄워 판을 적은 뒤 서버를 다시 켠 상태다. */
async function restarted(launch?: (app: string) => Promise<void>) {
	const app = join(tmp.dir, 'chrome');
	await writeFile(app, 'chrome one');
	// 띄우기 한참 전에 놓인 실행 파일이어야 한다. 막 바뀐 파일은 띄운 뒤에 바뀌었을 수 있어 판을 적지 않는다.
	const { ctimeMs } = await stat(app);
	while (Date.now() <= ctimeMs + 101) await delay(10);
	executable.mockResolvedValue(app);
	if (launch) version.mockImplementationOnce(async () => {
		await launch(app);
		return 'chromium/1';
	});
	expect((await pictures.serve(request(), read('one'))).headers.get('x-thumbnail-cache')).toBe('miss');
	await pictures.close();
	pictures = createThumbnails({ cacheDir: tmp.dir, engine: 'chromium', serveMedia, verifyMedia });
	version.mockClear();
	draw.mockClear();
	return app;
}

it('실행 파일이 그대로면 다시 켠 서버는 브라우저를 띄우지 않고 찍어 둔 그림을 준다', async () => {
	await restarted();
	const response = await pictures.serve(request(), read('one'));
	expect([response.status, response.headers.get('x-thumbnail-cache'), response.headers.get('x-thumbnail-engine')]).toEqual([200, 'hit', 'chromium/1']);
	expect(version).not.toHaveBeenCalled();
	expect(draw).not.toHaveBeenCalled();
});

it.each<[string, (app: string) => Promise<unknown>]>([
	['같은 길이로 고치고 수정 시각을 되돌린', async (app) => {
		const { atime, mtime } = await stat(app);
		await writeFile(app, 'chrome two');
		await utimes(app, atime, mtime);
	}],
	['다른 파일로 바꿔치기한', async (app) => {
		await writeFile(app + '.new', 'chrome one');
		await rename(app + '.new', app);
	}],
	['지운', (app) => unlink(app)]
])('%s 실행 파일은 띄워서 판을 다시 읽고 옛 그림을 내주지 않는다', async (_, change) => {
	await change(await restarted());
	version.mockResolvedValue('chromium/2');
	const response = await pictures.serve(request(), read('one'));
	expect([response.headers.get('x-thumbnail-cache'), response.headers.get('x-thumbnail-engine')]).toEqual(['miss', 'chromium/2']);
	expect(draw).toHaveBeenCalledTimes(1);
});

it.each<[string, () => Promise<unknown>]>([
	['띄우는 동안 실행 파일이 바뀌면', () => restarted((app) => writeFile(app, 'chrome two'))],
	['적어 둔 판을 읽을 수 없으면', async () => {
		await restarted();
		await writeFile(join(tmp.dir, 'capture-browser-chromium.json'), '{"version":"chromium/1"}');
	}]
])('%s 다음 서버도 띄워서 판을 읽는다', async (_, prepare) => {
	await prepare();
	await pictures.serve(request(), read('one'));
	expect(version).toHaveBeenCalled();
});

it('적어 둔 판과 다른 브라우저가 뜨면 그 그림을 옛 판으로 남기지 않고 다음 요청부터 새 판으로 찍는다', async () => {
	await restarted();
	const before = await files();
	version.mockImplementation(async () => {
		running.mockReturnValue(true);
		return 'chromium/2';
	});
	expect((await pictures.serve(request(), read('two'))).status).toBe(409);
	expect(draw).not.toHaveBeenCalled();
	expect(await files()).toEqual(before);
	const response = await pictures.serve(request(), read('two'));
	expect([response.status, response.headers.get('x-thumbnail-engine')]).toEqual([200, 'chromium/2']);
});

const never = new AbortController().signal;

it('미리 찍은 그림은 화면이 그대로 받고, 이미 있는 그림은 다시 찍지 않는다', async () => {
	expect(await pictures.ahead(read('one'), never)).toBe(png.length);
	expect((await pictures.serve(request(), read('one'))).headers.get('x-thumbnail-cache')).toBe('hit');
	// 있는지만 보는 데는 사람이 청한 그림이 나갔는지와 상관없이 기다리지 않는다
	const from = performance.now();
	expect(await pictures.ahead(read('one'), never)).toBe(png.length);
	expect(performance.now() - from).toBeLessThan(500);
	expect(draw).toHaveBeenCalledTimes(1);
	// 정리가 지운 파일은 있는 것으로 세지 않는다
	for (const name of await files()) await unlink(join(tmp.dir, 'thumbnails', name));
	expect(await pictures.ahead(read('one'), never)).toBe(png.length);
	expect(draw).toHaveBeenCalledTimes(2);
});

it('남길 수 없는 그림은 미리 찍지 않고, 지금 그릴 수 없는 그림은 다음에 다시 묻게 한다', async () => {
	expect(await pictures.ahead(read('one', false), never)).toBe(0);
	// 매체는 뒤에 채워질 수 있다
	expect(await pictures.ahead(async () => ({ status: 422, message: '매체 없음' }), never)).toBeNull();
	expect(draw).not.toHaveBeenCalled();
	expect(await pictures.ahead(async () => ({ status: 409, message: '세대가 바뀌었습니다.' }), never)).toBeNull();
	let reads = 0;
	expect(await pictures.ahead((document) => read(++reads > 2 ? 'changed' : 'one')(document), never)).toBeNull();
});

it('사람이 청한 그림이 남아 있거나 막 나갔으면 미리 찍기를 시작하지 않는다', async () => {
	const { started, finish } = waitForRelease();
	const asked = pictures.serve(request(), read('asked'));
	await started;
	const ahead = pictures.ahead(read('ahead'), never);
	await delay(1_200);
	expect.soft(draw).toHaveBeenCalledTimes(1);
	finish();
	expect((await asked).status).toBe(200);
	const answered = performance.now();
	await delay(300);
	expect.soft(draw).toHaveBeenCalledTimes(1);
	expect(await ahead).toBe(png.length);
	expect(performance.now() - answered).toBeGreaterThan(900);
	expect(draw).toHaveBeenCalledTimes(2);
});

it('미리 찍는 동안에도 사람은 두 장을 함께 찍고, 같은 그림이면 그 촬영에 합류한다', async () => {
	const { started, finish } = waitForRelease();
	const ahead = pictures.ahead(read('ahead'), never);
	await started;
	const held = waitForRelease();
	const first = pictures.serve(request(), read('first'));
	await held.started;
	const second = await pictures.serve(request(), read('second'));
	expect(second.headers.get('x-thumbnail-cache')).toBe('miss');
	held.finish();
	expect((await first).status).toBe(200);
	const same = pictures.serve(request(), read('ahead'));
	await setImmediate();
	finish();
	expect((await same).headers.get('x-thumbnail-cache')).toBe('shared');
	expect(await ahead).toBe(png.length);
	expect(draw).toHaveBeenCalledTimes(3);
	// 미리 찍은 한 장이 끝난 뒤에도 사람이 쓰는 것은 두 장까지다
	const pair = [waitForRelease(), waitForRelease()];
	const asked = ['third', 'fourth', 'fifth'].map((key) => pictures.serve(request(), read(key)));
	await Promise.all(pair.map((one) => one.started));
	await delay(50);
	expect(draw).toHaveBeenCalledTimes(5);
	for (const one of pair) one.finish();
	expect((await Promise.all(asked)).map(({ status }) => status)).toEqual([200, 200, 200]);
});

it('기다리던 미리 찍기는 멈추면 찍지 않고 끝난다', async () => {
	const { started, finish } = waitForRelease();
	const asked = pictures.serve(request(), read('asked'));
	await started;
	const stop = new AbortController();
	const stopped = pictures.ahead(read('one'), stop.signal);
	const closed = pictures.ahead(read('two'), never);
	const ends = Promise.allSettled([stopped, closed]);
	await delay(50);
	stop.abort();
	const closing = pictures.close();
	finish();
	await Promise.all([asked, closing]);
	expect((await ends).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
	expect(draw).toHaveBeenCalledTimes(1);
});

it('폭을 적으면 그 폭의 WebP 를 주고, 큰 그림과 ETag 를 섞지 않는다', async () => {
	const large = PNG.sync.write(new PNG({ width: 1280, height: 720 }));
	draw.mockResolvedValue({ ok: true, shots: [{ png: large, findings: [], misnamed: [] }] });
	const wide = (key: string, cacheable = true) => async (document: boolean) => ({ ...await read(key, cacheable)(document), canvas: { w: 1280, h: 720 } });
	const sized = (width: string, headers?: Record<string, string>) => new Request('http://example.invalid/?width=' + width, { headers });
	const full = await pictures.serve(request(), wide('one'));
	expect(Buffer.from(await full.arrayBuffer())).toEqual(large);
	const small = await pictures.serve(sized('384'), wide('one'));
	expect([small.status, small.headers.get('content-type'), small.headers.get('x-thumbnail-cache')]).toEqual([200, 'image/webp', 'hit']);
	expect(await sharp(await small.arrayBuffer()).metadata()).toMatchObject({ format: 'webp', width: 384, height: 216 });
	const middle = await pictures.serve(sized('768'), wide('one'));
	expect(await sharp(await middle.arrayBuffer()).metadata()).toMatchObject({ width: 768, height: 432 });
	const tags = [full, small, middle].map((response) => response.headers.get('etag') ?? '');
	expect(new Set(tags).size).toBe(3);
	expect((await pictures.serve(sized('384', { 'if-none-match': tags[1] }), wide('one'))).status).toBe(304);
	expect((await pictures.serve(sized('384', { 'if-none-match': tags[0] }), wide('one'))).status).toBe(200);
	const moving = await pictures.serve(sized('384'), wide('one', false));
	expect([moving.headers.get('content-type'), moving.headers.get('etag')]).toEqual(['image/webp', null]);
	// 디스크에는 원래 크기의 PNG 만 남는다
	expect(await files()).toEqual([expect.stringMatching(/^[0-9a-f]{64}\.png$/)]);
});

it.each(['0', '385', '384px', '', '384&width=768'])('받지 않는 폭(%s)은 찍지 않고 400으로 답한다', async (width) => {
	const response = await pictures.serve(new Request('http://example.invalid/?width=' + width), read('one'));
	expect(response.status).toBe(400);
	expect(draw).not.toHaveBeenCalled();
});
