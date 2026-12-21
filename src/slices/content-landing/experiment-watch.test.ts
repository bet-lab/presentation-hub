/** 감시와 시계를 직접 진행해 저장 요청의 시점, 취소, 재시도를 관찰한다. */
import { expect, it } from 'vitest';
import { createExperimentWatch, type ExperimentWatchPorts } from './experiment-watch.server.ts';

/** 각 실험은 독립된 폴더 하나를 가진다. */
const files = (name: string) => ({ name, root: '/' + name, owner: 'files' as const });

/** 실제 시각을 기다리는 대신 구독 중인 감시와 취소되지 않은 타이머만 깨운다. */
function fixture(options: Partial<ExperimentWatchPorts> = {}) {
	let now = 0;
	const events = new Map<string, { changed(): void; failed(error: unknown): void }>();
	const ticks = new Map<() => void, number>();
	const requests: [string, number][] = [];
	const errors: string[] = [];
	const watcher = createExperimentWatch({
		save: async (name) => { requests.push([name, now]); },
		clock: (ms, tick) => {
			ticks.set(tick, now + ms);
			return () => ticks.delete(tick);
		},
		watch: (root, changed, failed) => {
			events.set(root, { changed, failed });
			return () => events.delete(root);
		},
		onError: (name) => { errors.push(name); },
		...options
	});
	/** 동시에 만료한 타이머도 각각 진행하고 비동기 종료 처리까지 기다린다. */
	async function advance(ms: number) {
		const end = now + ms;
		for (;;) {
			const first = Math.min(...ticks.values());
			if (first > end) break;
			now = first;
			for (const [tick, time] of ticks) {
				if (time !== now) continue;
				ticks.delete(tick);
				tick();
			}
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		}
		now = end;
	}
	return { watcher, events, ticks, requests, advance, errors };
}

it('열람 한도 넷을 넘어도 모든 실험을 복원하고 마지막 편집 뒤 5초를 따로 센다', async () => {
	const { watcher, events, requests, advance } = fixture();
	for (const name of 'abcdef') watcher.track(files(name));
	await advance(4999);
	expect(requests).toEqual([]);
	events.get('/a')?.changed();
	watcher.track(files('b'));
	await advance(1);
	expect(requests).toEqual([...'bcdef'].map((name) => [name, 5000]));
	await advance(4998);
	expect(requests).toHaveLength(5);
	await advance(1);
	expect(requests.at(-1)).toEqual(['a', 9999]);
	await watcher.close();
});

it('충돌·인계·재개·종료 뒤 예전 알림으로는 저장할 수 없다', async () => {
	const { watcher, events, requests, advance, ticks } = fixture({ delayMs: 19 });
	const tree = files('one');
	watcher.track(tree);
	const stale = events.get(tree.root);
	watcher.track(tree, true);
	watcher.track(files('two'), true);
	watcher.track({ ...tree, name: 'other', owner: 'hub' });
	watcher.track(files('main'));
	stale?.changed();
	await advance(20);
	expect(requests).toEqual([]);
	expect(events.size).toBe(0);
	watcher.track(tree);
	await advance(18);
	stale?.changed();
	await advance(1);
	expect(requests).toEqual([['one', 39]]);
	events.get(tree.root)?.changed();
	watcher.track({ ...tree, owner: 'hub' });
	await advance(19);
	expect(requests).toHaveLength(1);
	watcher.track(files('three'));
	await watcher.close();
	watcher.track(tree);
	expect([ticks.size, events.size]).toEqual([0, 0]);
});

it('이전 요청이 큐에서 기다릴 때 편집하면 취소하고 한 번만 다시 요청한다', async () => {
	const pending = Promise.withResolvers<void>();
	const signals: AbortSignal[] = [];
	const { watcher, events, advance } = fixture({
		delayMs: 11,
		save: async (_, signal) => { signals.push(signal); await pending.promise; }
	});
	watcher.track(files('one'));
	await advance(11);
	expect(signals[0]?.aborted).toBe(false);
	for (let i = 0; i < 4; i++) {
		events.get('/one')?.changed();
		await advance(11);
	}
	expect(signals[0]?.aborted).toBe(true);
	expect(signals).toHaveLength(1);
	pending.resolve();
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
	expect(signals).toHaveLength(2);
	await watcher.close();
});

it('종료는 인계로 감시에서 빠진 요청도 취소하고 끝나기를 기다린다', async () => {
	const pending = Promise.withResolvers<void>();
	const signals: AbortSignal[] = [];
	const { watcher, advance } = fixture({
		save: async (_, signal) => { signals.push(signal); await pending.promise; }
	});
	watcher.track(files('one'));
	watcher.track(files('two'));
	await advance(5000);
	watcher.stop('one');
	expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
	let closed = false;
	const closing = watcher.close().then(() => { closed = true; });
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
	expect(closed).toBe(false);
	expect(signals[1]?.aborted).toBe(true);
	pending.resolve();
	await closing;
	expect(closed).toBe(true);
});

it('감시가 끊기면 다시 붙고 저장 실패 뒤에는 새 편집 없이도 재시도한다', async () => {
	let attempts = 0;
	const { watcher, events, advance, errors } = fixture({
		delayMs: 5,
		save: async () => { if (++attempts === 1) throw new Error('잠금'); }
	});
	watcher.track(files('one'));
	const old = events.get('/one');
	old?.failed(new Error('감시 중단'));
	await advance(30);
	expect(errors).toEqual(['one', 'one']);
	expect(attempts).toBe(2);
	expect(events.get('/one')).toBeDefined();
	expect(events.get('/one')).not.toBe(old);
	events.get('/one')?.changed();
	await advance(5);
	expect(attempts).toBe(3);
	await watcher.close();
});

it('편집과 인계가 섞인 임의 순서에서도 계속 활성인 실험의 마지막 예약만 남는다', async () => {
	const { watcher, events, requests, advance } = fixture({ delayMs: 12 });
	let seed = 42;
	const active = new Set<string>();
	for (let i = 0; i < 128; i++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const name = 'exp-' + (seed % 11);
		if (seed % 3 === 0) {
			watcher.stop(name);
			active.delete(name);
		} else {
			watcher.track(files(name));
			events.get('/' + name)?.changed();
			active.add(name);
		}
	}
	await advance(12);
	expect(requests.map(([name]) => name).sort()).toEqual([...active].sort());
	await watcher.close();
});
