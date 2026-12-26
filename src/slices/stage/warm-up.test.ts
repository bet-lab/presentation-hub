import { describe, expect, it } from 'vitest';
import { BootDeck, PresentMode } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import { abs, deckBoot, flush, GEN, BASE } from './deck-player-harness.client.ts';
import { cacheFile, CACHED_VIDEO_BYTES, createWarmUp, deckFileJobs, WARM_UP_GAP_MS, WARM_UP_REST_MS, type FileJob } from './warm-up.client.ts';

// 발표 문서가 아직 보이지 않은 구간의 파일을 미리 받는 차례. 시계는 시험이 손으로 진행시킨다.

const HASH = (digit: string): string => 'media:' + digit.repeat(64);

/** 부트 값의 덱에 segments 를 넣어 읽는다 */
function bootedDeck(segments: unknown): BootDeck {
	const read = readBoot(JSON.stringify({ ...deckBoot('present'), deck: { v: 1, id: 'demo', segments } }), BASE);
	if (!('mode' in read) || !(read.mode instanceof PresentMode) || !(read.mode.deck instanceof BootDeck)) throw new Error('시험의 결함: 덱의 부트 값이 아니다');
	return read.mode.deck;
}

/** 가짜 타이머. fire 는 걸린 것을 부르고 그 ms 를 돌려준다 */
function clock() {
	let timer: { ms: number; done(): void } | null = null;
	return {
		after: (ms: number, done: () => void) => {
			const own = { ms, done };
			timer = own;
			return () => { if (timer === own) timer = null; };
		},
		fire: async (): Promise<number | null> => {
			const due = timer;
			timer = null;
			due?.done();
			await flush();
			return due?.ms ?? null;
		},
		waiting: () => timer?.ms ?? null
	};
}

/** 멀리 있는 구간(9)의 파일을 받는 일 */
const far = (run: FileJob['run']): FileJob => ({ segments: new Set([9]), run });
/** 끊을 때까지 끝나지 않는 받기 */
const endless = (signal: AbortSignal): Promise<never> =>
	new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); });

describe('미리 받는 파일', () => {
	it('덱이 쓰는 장면의 코드와 스타일을 먼저, 구간에 적힌 매체를 나중에 구간의 차례로 받는다. 같은 파일은 한 번이다', async () => {
		const deck = bootedDeck([
			{ scene: 'b', props: { title: '하나', boxes: [{ image: HASH('1') }, { image: HASH('2') }] } },
			{ scene: 'a', props: { image: HASH('1') } },
			{ scene: 'b', props: {} }
		]);
		const asked: string[] = [];
		const jobs = deckFileJobs(deck, {
			importChunk: async (url) => { asked.push('import ' + url); },
			read: async (url) => { asked.push('read ' + url); },
			resolver: (ref) => '/m/' + ref.slice(6, 8)
		});
		for (const job of jobs) await job.run(new AbortController().signal);
		// 시험 덱의 장면 b 에는 스타일이 없다
		expect(asked).toEqual([
			'import ' + abs(`${GEN}/scenes/b.js`), 'import ' + abs(`${GEN}/scenes/a.js`), 'read ' + abs(`${GEN}/assets/a.css`), 'read /m/11', 'read /m/22'
		]);
		expect(jobs.map((job) => [...job.segments])).toEqual([[0, 2], [1], [1], [0, 1], [0]]);
	});

	it('구간을 읽을 수 없는 덱에서는 받지 않는다', () => {
		expect(deckFileJobs(bootedDeck('구간이 아니다'), { importChunk: async () => {}, read: async () => {}, resolver: (ref) => ref })).toEqual([]);
	});
});

describe('미리 받는 때', () => {
	it('정지 자리에 서 있는 동안에만 하나씩 받고, 이동을 시작하면 다음 자리까지 멈춘다', async () => {
		const time = clock();
		const done: number[] = [];
		const warm = createWarmUp([1, 2, 3].map((n) => far(async () => { done.push(n); })), time);
		expect(time.waiting()).toBeNull();
		warm.stand(0);
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(done).toEqual([1]);
		expect(time.waiting()).toBe(WARM_UP_GAP_MS);
		warm.leave(0);
		expect(time.waiting()).toBeNull();
		warm.stand(0);
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(await time.fire()).toBe(WARM_UP_GAP_MS);
		expect(done).toEqual([1, 2, 3]);
		expect(time.waiting()).toBeNull();
	});

	it('무대가 올린 지금 구간과 앞뒤 구간의 파일은 받지 않고, 그 구간에서 멀어지면 받는다', async () => {
		const time = clock();
		const done: number[] = [];
		const jobs = [[0], [1], [2], [3], [1, 4]].map((segments, n): FileJob => ({ segments: new Set(segments), run: async () => { done.push(n); } }));
		const warm = createWarmUp(jobs, time);
		warm.stand(1);
		await time.fire();
		expect(done).toEqual([3]);
		expect(time.waiting()).toBeNull();
		warm.leave(0);
		warm.stand(3);
		await time.fire();
		await time.fire();
		expect(done).toEqual([3, 0, 1]);
		expect(time.waiting()).toBeNull();
	});

	it('받던 파일을 쓰는 구간의 곁으로 가면 끊고, 그 구간을 떠난 뒤 나머지를 받고 나서 다시 받는다', async () => {
		const time = clock();
		const asked: string[] = [];
		let slow = true;
		const warm = createWarmUp([
			far((signal) => { asked.push('영상'); return slow ? endless(signal) : Promise.resolve(); }),
			{ segments: new Set([20]), run: async () => { asked.push('그림'); } }
		], time);
		warm.stand(0);
		await time.fire();
		warm.leave(8);
		warm.stand(8);
		await flush();
		slow = false;
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(asked).toEqual(['영상', '그림']);
		expect(time.waiting()).toBeNull();
		warm.leave(0);
		warm.stand(0);
		await time.fire();
		expect(asked).toEqual(['영상', '그림', '영상']);
	});

	it('다른 곳으로 가면 받던 파일을 끝까지 받고, 닿아 쉰 뒤에 나머지를 받는다', async () => {
		const time = clock();
		const video = Promise.withResolvers<void>();
		const asked: string[] = [];
		const warm = createWarmUp([
			far((signal) => { asked.push('영상'); signal.addEventListener('abort', () => video.reject(signal.reason)); return video.promise; }),
			far(async () => { asked.push('그림'); })
		], time);
		warm.stand(0);
		await time.fire();
		for (const to of [1, 2, 3]) {
			warm.leave(to);
			warm.stand(to);
			await flush();
			expect(time.waiting()).toBeNull();
		}
		video.resolve();
		await flush();
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(asked).toEqual(['영상', '그림']);
	});

	it('이동을 알리지 않고 선 자리가 바뀌어도 새 자리에서 무대가 올린 파일은 받지 않는다', async () => {
		const time = clock();
		const done: string[] = [];
		const warm = createWarmUp([far(async () => { done.push('하나'); })], time);
		warm.stand(0);
		warm.stand(9);
		await time.fire();
		expect(done).toEqual([]);
	});

	it('끊을 수 없는 받기가 이동하는 사이에 끝나면 다음 자리에 닿아 쉰 뒤에 이어 받는다', async () => {
		const time = clock();
		const first = Promise.withResolvers<void>();
		const done: string[] = [];
		const warm = createWarmUp([far(() => first.promise), far(async () => { done.push('둘'); })], time);
		warm.stand(0);
		await time.fire();
		warm.leave(0);
		first.resolve();
		await flush();
		expect(time.waiting()).toBeNull();
		warm.stand(0);
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(done).toEqual(['둘']);
	});

	it('받지 못한 파일은 나머지를 막지 않고, 다음 자리에서 다시 받는다', async () => {
		const time = clock();
		let online = false;
		const done: string[] = [];
		const warm = createWarmUp([
			far(() => { if (!online) throw new Error('끊겼다'); done.push('하나'); return Promise.resolve(); }),
			far(async () => { done.push('둘'); })
		], time);
		warm.stand(0);
		await time.fire();
		await time.fire();
		expect(done).toEqual(['둘']);
		expect(time.waiting()).toBeNull();
		online = true;
		warm.stand(0);
		await time.fire();
		expect(done).toEqual(['둘', '하나']);
	});

	it('닫으면 받던 파일을 끊고 더 받지 않는다', async () => {
		const time = clock();
		let cut = false;
		const warm = createWarmUp([far((signal) => endless(signal).finally(() => { cut = signal.aborted; })), far(async () => {})], time);
		warm.stand(0);
		await time.fire();
		warm.close();
		await flush();
		expect(cut).toBe(true);
		warm.stand(0);
		expect(time.waiting()).toBeNull();
	});
});

describe('파일을 브라우저 캐시에 남기기', () => {
	const signal = new AbortController().signal;
	/** 본문을 끝까지 읽었는지 도중에 놓았는지 센다 */
	const answer = (init: ResponseInit) => {
		const seen = { read: false, let: false };
		const body = new ReadableStream({
			pull: (stream) => { seen.read = true; stream.enqueue(new Uint8Array(1)); stream.close(); },
			cancel: () => { seen.let = true; }
		}, { highWaterMark: 0 });
		return { seen, get: async () => new Response(body, init) };
	};

	it('끝까지 읽는다. 화면이 받는 것보다 낮은 차례로 청하고 끊을 수 있다', async () => {
		const { seen, get } = answer({ headers: { 'content-type': 'video/mp4', 'content-length': String(CACHED_VIDEO_BYTES) } });
		let asked: RequestInit | undefined;
		await cacheFile('/m/1', signal, async (_, init) => { asked = init; return get(); });
		expect(seen).toEqual({ read: true, let: false });
		expect(asked).toEqual({ signal, priority: 'low' });
	});

	it('한도를 넘는 영상은 읽지 않고 놓는다', async () => {
		const { seen, get } = answer({ headers: { 'content-type': 'video/mp4', 'content-length': String(CACHED_VIDEO_BYTES + 1) } });
		await cacheFile('/m/1', signal, get);
		expect(seen).toEqual({ read: false, let: true });
	});

	it('실패한 답은 받지 못한 것으로 친다', async () => {
		await expect(cacheFile('/m/1', signal, async () => new Response('', { status: 503 }))).rejects.toThrow('503');
	});
});
