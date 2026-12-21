import { createHash } from 'node:crypto';
import { createCaptureBrowser, type WithPage } from '../../platform/capture-browser.server.ts';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import type { ReadThumbnail, ServeMedia, ThumbnailInput } from './ports.ts';
import { captureScreens } from './stops.server.ts';
import { thumbnailCache } from './thumbnail-cache.server.ts';

type Picture = { bytes: Uint8Array; hit: boolean };
type Current = {
	read(document: boolean): Promise<ThumbnailInput | null>;
	failure?: { cause: unknown };
};
type Job = { result: Promise<Picture | null>; stop: AbortController; waiting: Set<Current> };
const fail = (status: number, message: string) => new Response(message, { status, headers: { 'cache-control': 'no-store' } });
const changed = () => fail(409, '그림을 준비하는 동안 입력이 바뀌었습니다.');

async function shoot(input: ThumbnailInput, serveMedia: ServeMedia, withPage: WithPage, signal: AbortSignal) {
	if (input.html === null) throw new Error('캡처 문서가 없습니다.');
	const server = await startCaptureServer({ generationDir: input.dir, generationId: input.generation, serveMedia });
	try {
		const cancellable: WithPage = (canvas, run) => withPage(canvas, async (page) => {
			signal.throwIfAborted();
			const cancel = () => { void page.close().catch(() => {}); };
			signal.addEventListener('abort', cancel, { once: true });
			try {
				return await run(page);
			} finally {
				signal.removeEventListener('abort', cancel);
			}
		});
		const shot = await captureScreens({
			url: server.add(input.html), canvas: input.canvas, stops: input.stops, steps: [{ at: input.index, inspect: false }]
		}, cancellable, () => []);
		if (!shot.ok) throw new Error(shot.message);
		const picture = shot.shots[0];
		if (!picture) throw new Error('촬영한 그림이 없습니다.');
		return picture.png;
	} finally {
		await server.close();
	}
}

// 같은 키를 다른 세대나 작업 공간도 기다릴 수 있다. 처음 청한 쪽이 떠나면 남아 있는 요청으로 찍는다.
async function firstCurrent(waiting: Set<Current>, document: boolean) {
	for (const current of waiting) {
		if (current.failure) continue;
		try {
			const input = await current.read(document);
			if (input && waiting.has(current)) return input;
		} catch (cause) {
			// 감시가 멈춘 작업 공간의 오류는 그 요청에만 돌려주고, 같은 그림을 기다리는 다음 요청을 본다.
			current.failure = { cause };
		}
	}
	return null;
}

export function createThumbnails(o: { cacheDir: string; engine: 'chromium' | 'webkit'; serveMedia: ServeMedia }) {
	const browser = createCaptureBrowser(o.engine);
	const cache = thumbnailCache(o.cacheDir);
	const jobs = new Map<string, Job>();
	// 캐시 조회는 촬영 차례를 기다리지 않는다. 라이브와 모든 작업 공간을 통틀어 최대 두 페이지만 연다.
	const queue = new Set<() => void>();
	let running = 0;
	let closed = false;
	const acquire = async (signal: AbortSignal) => {
		if (signal.aborted) return false;
		if (running < 2) {
			running++;
			return true;
		}
		return new Promise<boolean>((resolve) => {
			const cancel = () => {
				queue.delete(resume);
				resolve(false);
			};
			const resume = () => {
				queue.delete(resume);
				signal.removeEventListener('abort', cancel);
				resolve(true);
			};
			queue.add(resume);
			signal.addEventListener('abort', cancel, { once: true });
		});
	};
	const draw = async (first: ThumbnailInput, key: string, signal: AbortSignal, waiting: Set<Current>): Promise<Picture | null> => {
		const cached = await cache.read(key, first.canvas);
		if (cached) return { bytes: cached, hit: true };
		if (!await acquire(signal)) return null;
		try {
			const input = await firstCurrent(waiting, true);
			if (!input || signal.aborted) return null;
			const bytes = await shoot(input, o.serveMedia, browser.withPage, signal);
			const published = await cache.publish(key, bytes, async () =>
				await firstCurrent(waiting, false) !== null && !signal.aborted);
			return published ? { bytes, hit: false } : null;
		} finally {
			const next = queue.values().next().value;
			if (next) next();
			else running--;
		}
	};

	const serve = async (request: Request, read: ReadThumbnail): Promise<Response> => {
		const { signal } = request;
		if (closed || signal.aborted) return changed();
		const input = await read(false);
		if ('status' in input) return fail(input.status, input.message);
		const version = await browser.version();
		const key = createHash('sha256').update(JSON.stringify(['thumbnail-v1', version, input.signature])).digest('hex');
		if (closed || signal.aborted) return changed();
		const current: Current = {
			async read(document) {
				if (closed || signal.aborted) return null;
				const latest = await read(document);
				if (closed || signal.aborted || 'status' in latest) return null;
				return latest.generation === input.generation && latest.signature === input.signature ? latest : null;
			}
		};
		const previous = jobs.get(key);
		const shared = previous !== undefined && !previous.stop.signal.aborted;
		let job: Job;
		if (shared) job = previous;
		else {
			const stop = new AbortController();
			const waiting = new Set<Current>();
			const result = draw(input, key, stop.signal, waiting).finally(() => {
				if (jobs.get(key)?.stop === stop) jobs.delete(key);
			});
			job = { result, stop, waiting };
			jobs.set(key, job);
		}
		job.waiting.add(current);
		const leave = () => {
			job.waiting.delete(current);
			if (!job.waiting.size) job.stop.abort();
		};
		signal.addEventListener('abort', leave, { once: true });
		try {
			const picture = await job.result;
			if (current.failure) throw current.failure.cause;
			if (!picture || !await current.read(false) || signal.aborted) return changed();
			const etag = '"' + key + '"';
			const headers = {
				'cache-control': 'private, no-cache', etag, 'content-type': 'image/png',
				'x-thumbnail-cache': shared ? 'shared' : picture.hit ? 'hit' : 'miss',
				'x-thumbnail-engine': version
			};
			const matches = request.headers.get('if-none-match')?.split(',').some((item) => {
				const tag = item.trim();
				return tag === '*' || tag === etag || tag === 'W/' + etag;
			});
			return matches ? new Response(null, { status: 304, headers }) : new Response(new Uint8Array(picture.bytes), { headers });
		} finally {
			signal.removeEventListener('abort', leave);
			leave();
		}
	};
	let closing: Promise<void> | undefined;
	const close = async () => {
		closed = true;
		for (const job of jobs.values()) job.stop.abort();
		await browser.close();
		await Promise.allSettled([...jobs.values()].map((job) => job.result));
	};
	return {
		serve: async (request: Request, read: ReadThumbnail) => {
			try {
				return await serve(request, read);
			} catch (error) {
				if (closed || request.signal.aborted) return changed();
				console.error('썸네일 촬영 실패', error);
				return fail(503, '그림을 만들지 못했습니다.');
			}
		},
		close: () => closing ??= close()
	};
}
