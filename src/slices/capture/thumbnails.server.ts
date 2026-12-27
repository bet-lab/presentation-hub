import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import * as kit from '@sveltejs/kit';
import { createCaptureBrowser, type WithPage } from '../../platform/capture-browser.server.ts';
import { readWhileActive } from '../../platform/read-while-active.server.ts';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import type { ReadThumbnail, ServeMedia, ThumbnailInput } from './ports.ts';
import { browserVersion } from './browser-version.server.ts';
import { smallPictures, smallWidth } from './small-pictures.server.ts';
import { captureScreens } from './stops.server.ts';
import { thumbnailCache } from './thumbnail-cache.server.ts';

/** 작업 공간은 요청당 한 번만 연다. 거기에서 얻은 읽기 함수로 촬영 전후의 입력을 확인한다. */
type Source = ReadThumbnail | { open(signal: AbortSignal, fromList: boolean): Promise<ReadThumbnail> };
type Picture = { bytes: Uint8Array; hit: boolean; sent?: ReadonlySet<string> };
type Current = {
	read(document: boolean): Promise<ThumbnailInput | null>;
	invalid: PromiseWithResolvers<null>;
};
type Job = { result: Promise<Picture | null>; stop: AbortController; waiting: Set<Current> };
/** 문자열은 디스크와 작업을 공유하는 키다. 재사용할 수 없는 촬영은 요청마다 고유한 심벌로 종료 때까지 추적한다. */
type JobKey = string | symbol;
const fail = (status: number, message: string) => new Response(message, { status, headers: { 'cache-control': 'no-store' } });
const changed = () => fail(409, '그림을 준비하는 동안 입력이 바뀌었습니다.');
/** 사람이 청한 그림을 마지막으로 준 뒤 이만큼(ms) 더 청하지 않아야 미리 찍는다. 목록을 훑는 동안의 요청 사이 틈보다 길다. */
const QUIET = 1_000;

/** 덱 목록의 그림에는 세대와 알림 차례가 함께 붙고, 편집 화면의 그림에는 모습의 이름이 붙는다. 세대만 붙인 주소는 직접 여는 요청이다. */
function fromList(request: Request): boolean {
	const query = new URL(request.url).searchParams;
	return query.has('look') || (query.has('generation') && query.has('revision'));
}

async function shoot(input: ThumbnailInput, serveMedia: ServeMedia, withPage: WithPage, signal: AbortSignal) {
	if (input.html === null) throw new Error('캡처 문서가 없습니다.');
	// 판을 옮긴 뒤에야 쓰임이 정해지는 매체는 이 촬영의 서버가 실제로 내보낸 해시로 확인한다.
	const sent = input.cacheable ? undefined : new Set<string>();
	const server = await startCaptureServer({
		generationDir: input.dir, generationId: input.generation, serveMedia,
		onMediaSent: sent ? (sha) => sent.add(sha) : undefined
	});
	try {
		signal.throwIfAborted();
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
		return { bytes: picture.png, hit: false, sent };
	} finally {
		await server.close();
	}
}

/** 첫 유효 요청만 문서를 만든다. 뒤에 있는 요청도 확인해 무효 요청을 대기 목록에서 즉시 뺀다. */
async function firstCurrent(waiting: Set<Current>, document: boolean) {
	let first: ThumbnailInput | null = null;
	for (const current of waiting) {
		try {
			const input = await current.read(document && !first);
			if (input) {
				if (waiting.has(current)) first ??= input;
				continue;
			}
			waiting.delete(current);
			// 저장 직전 마지막 입력까지 바뀌면 작업이 임시 파일을 걷고 null을 돌려준다. 취소는 leave가 즉시 알린다.
			if (document || waiting.size > 0) current.invalid.resolve(null);
		} catch (cause) {
			waiting.delete(current);
			current.invalid.reject(cause);
		}
	}
	return waiting.size ? first : null;
}

/** 한 허브에서 사람이 청한 촬영을 두 페이지로 제한한다. 미리 찍는 한 장은 따로 연다. close는 대기와 촬영을 취소하고 브라우저를 닫는다. */
export function createThumbnails(o: {
	cacheDir: string;
	engine: 'chromium' | 'webkit';
	serveMedia: ServeMedia;
	verifyMedia(sha: string): Promise<boolean>;
}) {
	const browser = createCaptureBrowser(o.engine);
	const engineVersion = browserVersion(o.cacheDir, o.engine, browser);
	const cache = thumbnailCache(o.cacheDir);
	const small = smallPictures();
	const jobs = new Map<JobKey, Job>();
	// 캐시 조회는 촬영 차례를 기다리지 않는다. 사람이 청한 그림은 라이브와 모든 작업 공간을 통틀어 최대 두 페이지만 연다.
	const queue = new Set<() => void>();
	let running = 0;
	// 사람이 청한 요청의 수와 마지막으로 답한 때. 미리 찍기는 이 요청이 없을 때만 한다.
	let asking = 0;
	let answered = -Infinity;
	const shutdown = new AbortController();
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
	/** 재사용할 수 없는 요청도 같은 대기열에서 촬영한다. 유효한 요청이 남지 않으면 결과를 버린다. */
	const draw = async (
		first: ThumbnailInput, key: JobKey, version: string, signal: AbortSignal, waiting: Set<Current>, spare: boolean
	): Promise<Picture | null> => {
		if (typeof key === 'string') {
			const cached = await readWhileActive(signal, () => cache.read(key, first.canvas));
			if (cached) return { bytes: cached, hit: true };
		}
		if (!spare && !await acquire(signal)) return null;
		try {
			// 적어 둔 판으로 열쇠를 만든 뒤 Chrome이 올라갔을 수 있다. 새 Chrome의 그림을 옛 열쇠로 남기지 않는다.
			if (await readWhileActive(signal, browser.version) !== version) return null;
			const input = await firstCurrent(waiting, true);
			if (!input || signal.aborted) return null;
			const picture = await shoot(input, o.serveMedia, browser.withPage, signal);
			if (signal.aborted) return null;
			if (typeof key === 'symbol') return picture;
			const published = await cache.publish(key, picture.bytes, async () =>
				await firstCurrent(waiting, false) !== null && !signal.aborted);
			return published ? picture : null;
		} finally {
			const next = spare ? undefined : queue.values().next().value;
			if (next) next();
			else if (!spare) running--;
		}
	};

	/** 그릴 입력과 그 그림의 키. 그릴 수 없으면 까닭을 담은 답이다. */
	const identify = async (read: ReadThumbnail, signal: AbortSignal) => {
		const input = await readWhileActive(signal, () => read(false));
		if (!input || signal.aborted) return changed();
		if ('status' in input) return fail(input.status, input.message);
		const version = await readWhileActive(signal, engineVersion);
		if (version === null || signal.aborted) return changed();
		// 입력 서명에 잡히지 않는 촬영 절차가 바뀌면 thumbnail-v2의 판을 올린다.
		const key: JobKey = input.cacheable
			? createHash('sha256').update(JSON.stringify(['thumbnail-v2', version, input.signature])).digest('hex')
			: Symbol();
		return { input, version, key };
	};

	/** 응답 직전 각 요청의 입력을 다시 확인한다. 재사용할 수 없는 그림에는 조건부 요청을 적용하지 않는다. */
	const serve = async (request: Request, read: ReadThumbnail, signal: AbortSignal, spare: boolean): Promise<Response> => {
		const width = smallWidth(new URL(request.url).searchParams);
		if (width === 'unknown') return fail(400, '그림의 폭은 384나 768만 받습니다.');
		const found = await identify(read, signal);
		if (found instanceof Response) return found;
		const { input, version, key } = found;
		const current: Current = {
			invalid: Promise.withResolvers<null>(),
			async read(document) {
				// 한 대기자의 조회가 멈춰도 다음 대기자 검사는 계속할 수 있어야 한다.
				const latest = await readWhileActive(signal, () => read(document));
				if (!latest || signal.aborted || 'status' in latest) return null;
				if (latest.generation !== input.generation || latest.signature !== input.signature || latest.cacheable !== input.cacheable) return null;
				return latest;
			}
		};
		const previous = jobs.get(key);
		// 마지막 입력이 무효가 된 뒤 작업 목록에서 지우기 전까지는 합류할 수 없다.
		const shared = previous !== undefined && previous.waiting.size > 0 && !previous.stop.signal.aborted;
		let job: Job;
		if (shared) {
			job = previous;
			job.waiting.add(current);
		} else {
			const stop = new AbortController();
			const waiting = new Set([current]);
			const result = draw(input, key, version, stop.signal, waiting, spare).finally(() => {
				if (jobs.get(key)?.stop === stop) jobs.delete(key);
			});
			job = { result, stop, waiting };
			jobs.set(key, job);
		}
		const leave = () => {
			job.waiting.delete(current);
			if (signal.aborted) current.invalid.resolve(null);
			if (!job.waiting.size) job.stop.abort();
		};
		signal.addEventListener('abort', leave, { once: true });
		try {
			// 입력 변경과 감시 오류는 다른 요청의 촬영 결과나 취소와 무관하게 확정한다.
			const picture = await Promise.race([job.result, current.invalid.promise]);
			if (!picture || !await current.read(false) || signal.aborted) return changed();
			const image = { 'content-type': width ? 'image/webp' : 'image/png', 'x-thumbnail-engine': version };
			const body = async (kept: string | null) =>
				new Uint8Array(width ? await small(kept, width, picture.bytes) : picture.bytes);
			if (typeof key === 'symbol') {
				for (const sha of picture.sent ?? []) {
					if (!await readWhileActive(signal, () => o.verifyMedia(sha)) || signal.aborted) return changed();
				}
				return new Response(await body(null), {
					headers: { ...image, 'cache-control': 'no-store', 'x-thumbnail-cache': 'bypass' }
				});
			}
			const etag = '"' + key + (width ? '-' + width : '') + '"';
			const headers = {
				...image, 'cache-control': 'private, no-cache', etag,
				'x-thumbnail-cache': shared ? 'shared' : picture.hit ? 'hit' : 'miss'
			};
			const matches = request.headers.get('if-none-match')?.split(',').some((item) => {
				const tag = item.trim();
				return tag === '*' || tag === etag || tag === 'W/' + etag;
			});
			return matches ? new Response(null, { status: 304, headers }) : new Response(await body(key), { headers });
		} finally {
			signal.removeEventListener('abort', leave);
			leave();
		}
	};
	let closing: Promise<void> | undefined;
	const close = async () => {
		shutdown.abort();
		for (const job of jobs.values()) job.stop.abort();
		await browser.close();
		await Promise.allSettled([...jobs.values()].map((job) => job.result));
	};
	/** spare 는 사람이 쓰는 두 페이지 밖에서 찍는다는 뜻이다. 미리 찍기만 쓰고, 한 번에 한 장이다. */
	const open = async (request: Request, source: Source, spare = false) => {
		const signal = AbortSignal.any([request.signal, shutdown.signal]);
		// 여는 문에서 줄을 서거나 감시를 멈추는 동안에도 바로 답한다. 열기 자체의 404·503은 라우트에 맡긴다.
		const read = typeof source === 'function' ? source : await readWhileActive(signal, () => source.open(signal, fromList(request)));
		if (!read || signal.aborted) return changed();
		try {
			return await serve(request, read, signal, spare);
		} catch (error) {
			if (signal.aborted) return changed();
			// 작업 공간을 연 뒤에도 다른 요청이 그 감시를 밀어낼 수 있다.
			if (typeof source === 'function' || !kit.isHttpError(error, 503)) console.error('썸네일 촬영 실패', error);
			return fail(503, '그림을 만들지 못했습니다.');
		}
	};
	/** 사람이 기다리는 요청. 이 요청이 있는 동안에는 미리 찍기를 새로 시작하지 않는다. */
	const ask = async (request: Request, source: Source) => {
		asking++;
		try {
			return await open(request, source);
		} finally {
			asking--;
			answered = performance.now();
		}
	};
	/** 사람이 청한 요청이 끝나고 조금 더 조용해질 때까지 기다린다. */
	const quiet = async (signal: AbortSignal) => {
		while (asking > 0 || performance.now() - answered < QUIET) await delay(QUIET, undefined, { signal, ref: false });
	};
	return {
		serve: ask,
		/**
		 * 사람이 청하기 전에 찍어 둔다. 이미 있는 그림은 파일을 읽지 않고, 없으면 사람이 청한 그림이 모두 나간 뒤에 찍는다. 찍는 동안 온 요청은
		 * 두 페이지를 그대로 쓰거나 같은 촬영에 합류한다. 그 그림의 바이트 수를 준다. 남길 수 없거나 찍다가 실패한 그림은 0이다. 그사이 입력이
		 * 바뀌었거나 매체처럼 뒤에 채워질 것이 없어 지금 그릴 수 없으면 null이고, 다음에 다시 물어야 한다.
		 */
		ahead: async (read: ReadThumbnail, stop: AbortSignal): Promise<number | null> => {
			const signal = AbortSignal.any([stop, shutdown.signal]);
			const found = await identify(read, signal);
			if (found instanceof Response) return null;
			if (typeof found.key !== 'string') return 0;
			const kept = await cache.size(found.key);
			if (kept !== null) return kept;
			await quiet(signal);
			const response = await open(new Request('http://localhost/', { signal }), read, true);
			if (response.status === 409) return null;
			return response.ok ? (await response.arrayBuffer()).byteLength : 0;
		},
		/** 화면이 아니라 허브가 쓸 그림이다. 같은 캐시와 차례를 쓴다. ms 안에 찍지 못하거나 그릴 수 없으면 null이다. */
		take: async (read: ReadThumbnail, ms: number): Promise<{ type: string; bytes: Uint8Array } | null> => {
			const response = await ask(new Request('http://localhost/', { signal: AbortSignal.timeout(ms) }), read);
			const type = response.headers.get('content-type');
			return response.ok && type ? { type, bytes: new Uint8Array(await response.arrayBuffer()) } : null;
		},
		close: () => closing ??= close()
	};
}
