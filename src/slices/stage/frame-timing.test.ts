/** 발표 문서의 계측 범위, 실제 재생과 같은 사건 열, 통계와 보관 한도를 확인한다. */
import { expect, it } from 'vitest';
import {
	FLOW, GEN, abs, deckBoot, deferred, fakePlayback, fakeScene, flush, passFrames, start, type Harness
} from './deck-player-harness.client.ts';
import { createFrameTiming, type TimingPhase } from './frame-timing.client.ts';

/** 수동 시계로 실제 무대의 첫 준비까지 마친다. */
async function opened(at: number, overrides: Parameters<typeof start>[0] = {}) {
	const h = start({ boot: deckBoot('present'), heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW, ...overrides });
	h.begin(at);
	await passFrames(h);
	return h;
}

/** 없으면 undefined로 돌려주어 표본 0개와 구별한다. */
function row(h: Harness, scene: string, phase: TimingPhase) {
	return h.readTiming?.().rows.find((r) => r.scene === scene && r.phase === phase);
}

/** 흘러간 시간과 그 다음 틱을 함께 보낸다. */
function tick(h: Harness, ms: number) {
	h.advance(ms);
	h.frame();
}

it('발표 문서에서만 집계를 읽는다. 캡처와 삽입 문서는 열지 않는다', () => {
	expect(start({ boot: deckBoot('present') }).readTiming).toBeDefined();
	expect(start({ boot: deckBoot('capture') }).readTiming).toBeUndefined();
	expect(start().readTiming).toBeUndefined();
});

it('첫 틱과 도착 준비 대기를 빼고 도착 뒤 간격을 따로 센다. 장면 시각은 그대로 흐른다', async () => {
	const h = await opened(0);
	expect(row(h, 'a', 'held')?.intervalMs.count).toBe(0);
	h.linkSource.onCommand({ action: 'next' });
	tick(h, 9000);
	tick(h, 16);
	tick(h, 784);
	expect(row(h, 'a', 'active')?.intervalMs).toEqual({ count: 2, total: 2, median: 400, p95: 784, max: 784 });
	tick(h, 1500);
	await passFrames(h);
	await h.deck.ready();
	tick(h, 300);
	tick(h, 18);
	expect(row(h, 'a', 'settling')?.intervalMs.count).toBe(0);
	expect(row(h, 'a', 'dwelling')?.intervalMs).toMatchObject({ count: 1, max: 18 });
	expect(h.linkSource.state().time).toBeCloseTo(2.618);
	expect(h.replies).toEqual([]);
});

it('교차 중 간격은 들어오는 장면에 한 번만, 그리기와 뒤늦은 준비는 각각의 호출에만 붙인다', async () => {
	const wait = deferred<void>();
	/** 각 장면의 update에 서로 다른 비용을 주고 나가는 장면만 약속을 돌려준다. */
	const scene = (id: string, ms: number) => ({
		...fakeScene(id),
		mount: () => ({
			update: () => {
				h.advance(ms);
				return id === 'a' ? wait.promise : undefined;
			},
			destroy() {}
		})
	});
	const h = await opened(1, { chunks: {
		[abs(GEN + '/scenes/a.js')]: scene('a', 3),
		[abs(GEN + '/scenes/b.js')]: scene('b', 7)
	} });
	h.linkSource.onCommand({ action: 'next' });
	tick(h, 100);
	tick(h, 16);
	wait.resolve();
	await flush();
	expect(row(h, 'a', 'leaving')?.drawMs).toMatchObject({ count: 1, max: 3 });
	expect(row(h, 'b', 'entering')?.drawMs.max).toBe(7);
	expect(row(h, 'a', 'leaving')?.readyMs).toMatchObject({ count: 1, max: 123 });
	expect(row(h, 'b', 'entering')?.readyMs.count).toBe(0);
	expect(row(h, 'b', 'entering')?.intervalMs).toMatchObject({ count: 1, max: 16 });
	expect(h.readTiming?.().rows.reduce((count, entry) => count + entry.intervalMs.total, 0)).toBe(1);
});

it('숨기 전 시작한 준비, 배경 탭, 건너뛰기와 새 이동에 걸친 시간을 버린다', async () => {
	const wait = deferred<void>();
	const h = await opened(0, { chunks: {
		[abs(GEN + '/scenes/a.js')]: { ...fakeScene('a'), mount: () => ({ update: () => wait.promise, destroy() {} }) },
		[abs(GEN + '/scenes/b.js')]: fakeScene('b')
	} });
	h.linkSource.onCommand({ action: 'next' });
	tick(h, 30);
	tick(h, 15);
	const before = h.readTiming?.();
	h.setHidden(true);
	tick(h, 9000);
	h.linkSource.onCommand({ action: 'prev' });
	await flush();
	expect(h.readTiming?.()).toEqual(before);
	h.setHidden(false);
	wait.resolve();
	await passFrames(h);
	expect(row(h, 'a', 'active')?.readyMs.max).toBeNull();
	h.linkSource.onCommand({ action: 'next' });
	tick(h, 7000);
	tick(h, 19);
	h.linkSource.onCommand({ action: 'prev' });
	await passFrames(h);
	h.linkSource.onCommand({ action: 'next' });
	tick(h, 8000);
	tick(h, 17);
	expect(row(h, 'a', 'active')?.intervalMs).toMatchObject({ count: 3, median: 17, max: 19 });
});

it('첫 준비가 늦은 장면의 대기를 이동 간격에 넣지 않고, 숨은 동안을 걸친 약속은 버린다', async () => {
	const first = deferred<void>();
	const next = deferred<void>();
	const h = start({
		boot: deckBoot('present'), heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => FLOW,
		chunks: {
			[abs(GEN + '/scenes/a.js')]: { ...fakeScene('a'), mount: () => ({ ready: first.promise, update() {}, destroy() {} }) },
			[abs(GEN + '/scenes/b.js')]: { ...fakeScene('b'), mount: () => ({ ready: next.promise, update() {}, destroy() {} }) }
		}
	});
	h.begin(0);
	await flush();
	h.linkSource.onCommand({ action: 'next' });
	tick(h, 10);
	tick(h, 320);
	first.resolve();
	await flush();
	tick(h, 25);
	tick(h, 18);
	expect(row(h, 'a', 'held')?.readyMs).toMatchObject({ count: 1, max: 330 });
	expect(row(h, 'a', 'active')?.intervalMs).toMatchObject({ count: 1, max: 18 });
	h.setHidden(true);
	h.advance(2000);
	h.setHidden(false);
	next.resolve();
	await flush();
	expect(row(h, 'b', 'idle')?.readyMs.count).toBe(0);
});

it('긴 발표에서도 최근 표본과 행만 유지하고, 읽기와 반환값 변경이 다음 집계에 섞이지 않는다', () => {
	const timing = createFrameTiming({ now: () => 0, hidden: () => false });
	const { sampleLimit, rowLimit } = timing.snapshot();
	expect(sampleLimit).toBe(512);
	expect(rowLimit).toBe(128);
	let at = 0;
	timing.tick(at, 'board', 'active');
	for (let i = 1; i <= 2 * sampleLimit; i++) {
		at += i <= sampleLimit ? 10000 : i - sampleLimit;
		timing.tick(at, 'board', 'active');
		if (i % 7 === 0) timing.snapshot().rows.splice(0);
	}
	expect(timing.snapshot().rows[0]?.intervalMs).toEqual({ count: 512, total: 1024, median: 256.5, p95: 487, max: 512 });
	for (let i = 0; i < 2 * rowLimit; i++) timing.start('scene-' + i, 'idle')?.('drawMs');
	expect(timing.snapshot().rows).toHaveLength(rowLimit);
	expect(timing.snapshot().rows[0]).toMatchObject({ scene: 'scene-128', drawMs: { count: 1, median: 0 } });
});

it('무작위 순서로 주어진 20개 표본의 중앙값과 P95는 순서에 무관하다', () => {
	let seed = 37;
	for (let round = 0; round < 50; round++) {
		const timing = createFrameTiming({ now: () => 0, hidden: () => false });
		const pool = Array.from({ length: 20 }, (_, i) => i + 1);
		let at = 0;
		timing.tick(at, 'a', 'active');
		while (pool.length) {
			seed = (seed * 48271) % 2147483647;
			at += pool.splice(seed % pool.length, 1)[0] ?? 0;
			timing.tick(at, 'a', 'active');
		}
		expect(timing.snapshot().rows[0]?.intervalMs, 'seed=37, round=' + round)
			.toMatchObject({ count: 20, median: 10.5, p95: 19, max: 20 });
	}
});
