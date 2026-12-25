import { describe, expect, it } from 'vitest';
import { BootDeck, PresentMode } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import { abs, deckBoot, flush, GEN, BASE } from './deck-player-harness.client.ts';
import { createWarmUp, deckFileJobs, WARM_UP_GAP_MS, WARM_UP_REST_MS } from './warm-up.client.ts';

// 발표 문서가 아직 보이지 않은 구간의 파일을 미리 받는 차례. 시계는 시험이 손으로 진행시킨다.

const HASH = (digit: string): string => 'media:' + digit.repeat(64);

/** 부트 값의 덱에 segments 를 넣어 읽는다 */
function bootedDeck(segments: unknown[]): BootDeck {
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

describe('미리 받는 파일', () => {
	it('덱이 쓰는 장면의 코드와 스타일을 먼저, 구간에 적힌 매체를 한 번씩 나중에 받는다', async () => {
		const deck = bootedDeck([
			{ scene: 'a', props: { title: '하나', boxes: [{ image: HASH('1') }, { image: HASH('2') }] } },
			{ scene: 'a', props: { image: HASH('1') } }
		]);
		const asked: string[] = [];
		const jobs = deckFileJobs(deck, {
			importChunk: async (url) => { asked.push('import ' + url); },
			read: async (url) => { asked.push('read ' + url); },
			resolver: (ref) => '/m/' + ref.slice(6, 8)
		});
		for (const job of jobs) await job();
		expect(asked).toEqual([
			'import ' + abs(`${GEN}/scenes/a.js`), 'read ' + abs(`${GEN}/assets/a.css`), 'read /m/11', 'read /m/22'
		]);
	});

	it('구간을 읽을 수 없는 덱에서는 받지 않는다', () => {
		const deck = bootedDeck([]);
		expect(deckFileJobs({ ...deck, source: { ...deck.source, deck: null } }, { importChunk: async () => {}, read: async () => {}, resolver: (ref) => ref })).toEqual([]);
	});
});

describe('미리 받는 때', () => {
	it('정지 자리에 서 있는 동안에만 하나씩 받고, 이동을 시작하면 다음 자리까지 멈춘다', async () => {
		const time = clock();
		const done: number[] = [];
		const warm = createWarmUp([1, 2, 3].map((n) => async () => { done.push(n); }), time);
		expect(time.waiting()).toBeNull();
		warm.stand();
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(done).toEqual([1]);
		expect(time.waiting()).toBe(WARM_UP_GAP_MS);
		warm.leave();
		expect(time.waiting()).toBeNull();
		warm.stand();
		expect(await time.fire()).toBe(WARM_UP_REST_MS);
		expect(await time.fire()).toBe(WARM_UP_GAP_MS);
		expect(done).toEqual([1, 2, 3]);
		expect(time.waiting()).toBeNull();
	});

	it('이동하는 사이에 끝난 파일은 다음 파일을 부르지 않는다', async () => {
		const time = clock();
		const first = Promise.withResolvers<void>();
		const done: string[] = [];
		const warm = createWarmUp([() => first.promise, async () => { done.push('둘'); }], time);
		warm.stand();
		await time.fire();
		warm.leave();
		first.resolve();
		await flush();
		expect(time.waiting()).toBeNull();
		warm.stand();
		await time.fire();
		expect(done).toEqual(['둘']);
	});

	it('받지 못한 파일은 나머지를 막지 않고, 다음 자리에서 다시 받는다', async () => {
		const time = clock();
		let online = false;
		const done: string[] = [];
		const warm = createWarmUp([
			() => { if (!online) throw new Error('끊겼다'); done.push('하나'); return Promise.resolve(); },
			async () => { done.push('둘'); }
		], time);
		warm.stand();
		await time.fire();
		await time.fire();
		expect(done).toEqual(['둘']);
		expect(time.waiting()).toBeNull();
		online = true;
		warm.stand();
		await time.fire();
		expect(done).toEqual(['둘', '하나']);
	});

	it('닫으면 걸어 둔 받기를 거두고 더 받지 않는다', async () => {
		const time = clock();
		const done: number[] = [];
		const warm = createWarmUp([async () => { done.push(1); }], time);
		warm.stand();
		warm.close();
		expect(time.waiting()).toBeNull();
		warm.stand();
		expect(time.waiting()).toBeNull();
		expect(done).toEqual([]);
	});
});
