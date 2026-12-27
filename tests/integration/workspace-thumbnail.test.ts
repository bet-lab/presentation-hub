import { getEventListeners } from 'node:events';
import { dirname, join } from 'node:path';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { isHttpError } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { startHub, type HubApp } from '../../src/apps/hub-server/compose.ts';
import { listWorktrees } from '../../src/slices/workspaces/worktrees.server.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

// 조립한 허브의 실제 문, 감시 한도, 세대 풀과 알림을 쓴다. 빌더만 띄우지 않고 목록·감시의 완료를 한 번씩 붙잡는다.
vi.mock('../../src/slices/workspaces/worktrees.server.ts', async (load) => {
	const original = await load<typeof import('../../src/slices/workspaces/worktrees.server.ts')>();
	return { ...original, listWorktrees: vi.fn(original.listWorktrees) };
});
vi.mock('../../src/slices/stage-build/watch.server.ts', () => {
	const snapshot = () => ({ generation: null, lastBuild: null });
	const createGenerations = () => ({
		current: async () => snapshot(),
		withCommit: async () => ({ ...snapshot(), commit: null }),
		file: async () => new Response(null, { status: 404 }),
		idle: async () => {}, confirmSources: () => true, settled: () => true,
		rebuild: () => {},
		suspend: async () => {},
		restart: () => {},
		close: async () => {}
	});
	return {
		createGenerations,
		createGenerationWatch: () => ({
			generations: createGenerations(), snapshot,
			pause: async () => {}, checkpoint: () => {}, resume: () => {}, adopt: vi.fn(), sourcesFor: vi.fn()
		})
	} satisfies typeof import('../../src/slices/stage-build/watch.server.ts');
});
const { started, stopped, current } = vi.hoisted(() => ({
	started: vi.fn(), stopped: vi.fn(), current: vi.fn()
}));
vi.mock('../../src/slices/stage-build/generation-pool.server.ts', async (load) => {
	const original = await load<typeof import('../../src/slices/stage-build/generation-pool.server.ts')>();
	return {
		createGenerationPool: (...args: Parameters<typeof original.createGenerationPool>) => {
			const pool = original.createGenerationPool(...args);
			// 그림은 세대와 같은 판의 덱을 함께 읽는다. 실제 읽기에 들어가기 직전에서 기다린다.
			const read: typeof pool.read = async (o, use) => {
				await current(o.name);
				return pool.read(o, use);
			};
			return {
				...pool,
				read,
				async start(o: { name: string; contentRoot: string }) {
					const result = await pool.start(o);
					await started(o.name);
					return result;
				},
				async stop(o: { name: string }) {
					await pool.stop(o);
					await stopped(o.name);
				},
				async current(o: { name: string }) {
					await current(o.name);
					return pool.current(o);
				}
			};
		}
	};
});

let content: ContentRepo;
let hub: HubApp;

async function openHub(limit: string) {
	const home = dirname(content.root);
	hub = await startHub({
		PRESENTATION_CONTENT: content.root, HUB_WATCH_LIMIT: limit,
		HUB_CACHE_DIR: join(home, 'cache'), HUB_DATA_DIR: join(home, 'data'),
		// 저장의 답을 미리 만드는 빌더가 돌면 종료가 그 자식까지 기다려, 작업 공간의 종료만 잴 수 없다.
		NODE_ENV: 'test', HUB_TEST_SKIP_PREPARE: '1', HUB_WARM_UP: '0'
	}, false);
	// 실제 서버처럼 시작 복구를 마치고, 라이브의 첫 목록 조회까지 끝낸 뒤 작업 공간의 취소·종료만 잰다.
	await hub.decks();
}

beforeAll(async () => {
	content = await contentRepo();
	for (const name of ['a', 'b', 'c']) await content.addWorktree(name, name);
});
afterAll(() => content.cleanup());
beforeEach(async () => {
	vi.resetAllMocks();
	vi.stubEnv('HOME', dirname(content.root));
	vi.stubEnv('XDG_CONFIG_HOME', dirname(content.root));
	await openHub('1');
});
afterEach(async () => {
	try {
		await hub.close();
	} finally {
		vi.unstubAllEnvs();
	}
});

function pause() {
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	return {
		entered: entered.promise,
		wait: () => {
			entered.resolve();
			return resume.promise;
		},
		release: resume.resolve
	};
}

function pauseScan() {
	const scan = pause();
	const list = vi.mocked(listWorktrees).getMockImplementation();
	if (!list) throw new Error('목록 조회가 없다');
	vi.mocked(listWorktrees).mockImplementationOnce(async (root) => {
		const listed = await list(root);
		await scan.wait();
		return listed;
	});
	return scan;
}

function thumbnail(name: string, controller = new AbortController()) {
	const request = new Request('http://test.invalid/w/' + name + '/scenes/sample/thumbnail', { signal: controller.signal });
	const answer = hub.workspaceThumbnail(name, request, { scene: 'sample' });
	return { request, answer, cancel: () => controller.abort() };
}

async function cancelled(pending: ReturnType<typeof thumbnail>) {
	const early = await Promise.race([pending.answer, setImmediate()]);
	expect.soft(early?.status).toBe(409);
	expect.soft(early?.headers.get('cache-control')).toBe('no-store');
	expect.soft(getEventListeners(pending.request.signal, 'abort')).toHaveLength(0);
}

async function events(name: string) {
	const response = hub.workspaceEvents(name);
	await response.body?.cancel();
	return response.status;
}

it.each(['요청 취소', '알림 종료', '허브 종료'])('목록을 읽는 도중 %s 시 조회가 끝나기 전에 답하고 다른 감시를 밀어내지 않는다', async (action) => {
	await hub.workspaceHome('a');
	const reader = hub.workspaceEvents('a').body?.getReader();
	// 구독하자마자 오는 첫 알림을 읽어 두면, 다음 읽기는 연결이 닫힐 때만 끝난다.
	expect(new TextDecoder().decode((await reader?.read())?.value)).toContain('event: subscribed');
	const scan = pauseScan();
	const pending = thumbnail('b');
	await scan.entered;
	if (action === '요청 취소') pending.cancel();
	if (action === '알림 종료') hub.closeStreams();
	const closing = action === '허브 종료' ? hub.close() : undefined;
	try {
		await cancelled(pending);
		if (closing) expect.soft(await Promise.race([closing.then(() => true), setImmediate(false)])).toBe(true);
		else {
			// 취소한 조회가 끝나지 않아도 같은 작업 공간의 정상 요청은 문을 통과한다.
			const next = hub.workspaceHome('a');
			expect.soft(await Promise.race([next, delay(1500, null, { ref: false })])).toEqual({ name: 'a' });
		}
	} finally {
		scan.release();
	}
	await closing;
	await pending.answer;
	expect(started.mock.calls).toEqual([['a']]);
	expect(current).not.toHaveBeenCalled();
	expect(await events('b')).toBe(204);
	expect(await events('a')).toBe(closing ? 204 : 200);
	expect(await Promise.race([reader?.read().then((r) => r.done), setImmediate(false)])).toBe(action !== '요청 취소');
	await reader?.cancel();
});

it('다른 요청 뒤에 줄 선 취소와 미리 취소한 요청은 목록을 읽지 않는다', async () => {
	const scan = pauseScan();
	const opening = hub.workspaceHome('a');
	await scan.entered;
	const waiting = thumbnail('b');
	waiting.cancel();
	const controller = new AbortController();
	controller.abort();
	const prior = thumbnail('c', controller);
	try {
		await Promise.all([cancelled(waiting), cancelled(prior)]);
	} finally {
		scan.release();
	}
	await Promise.all([opening, waiting.answer, prior.answer]);
	await hub.workspaceHome('a');
	expect(listWorktrees).toHaveBeenCalledTimes(2);
	expect(started.mock.calls).toEqual([['a']]);
	expect(stopped).not.toHaveBeenCalled();
});

const changes = ['멈춤', '시작'].flatMap((phase) => ['취소', '알림 종료'].map((action) => ({ phase, action })));
it.each(changes)('감시 $phase 도중 $action 시 진행하던 변경을 정리한 뒤 정상 요청만 연다', async ({ phase, action }) => {
	await hub.workspaceHome('a');
	const change = pause();
	(phase === '멈춤' ? stopped : started).mockImplementationOnce(change.wait);
	const pending = thumbnail('b');
	await change.entered;
	if (action === '취소') pending.cancel();
	else hub.closeStreams();
	// 시작을 마친 b는 먼저 정리해야 한다. 바로 뒤에 같은 이름을 연 정상 요청의 감시까지 끊어서는 안 된다.
	const name = phase === '멈춤' ? 'c' : 'b';
	const next = hub.workspaceHome(name);
	try {
		await cancelled(pending);
		expect(listWorktrees).toHaveBeenCalledTimes(2);
	} finally {
		change.release();
	}
	await Promise.all([next, pending.answer]);
	expect(started.mock.calls).toEqual(phase === '멈춤' ? [['a'], ['c']] : [['a'], ['b'], ['b']]);
	expect(stopped.mock.calls).toEqual(phase === '멈춤' ? [['a']] : [['a'], ['b']]);
	expect(current).not.toHaveBeenCalled();
	expect(await events(name)).toBe(200);
	expect(await events(name === 'c' ? 'b' : 'c')).toBe(204);
});

it('열어 둔 작업 공간을 다시 열다 취소해도 감시와 마지막으로 연 차례를 유지한다', async () => {
	await hub.close();
	await openHub('2');
	await hub.workspaceHome('a');
	await hub.workspaceHome('b');
	const scan = pauseScan();
	const pending = thumbnail('a');
	await scan.entered;
	pending.cancel();
	await cancelled(pending);
	scan.release();
	await expect(thumbnail('missing').answer).rejects.toSatisfy((cause: unknown) => isHttpError(cause, 404));
	expect(stopped).not.toHaveBeenCalled();
	expect(await events('a')).toBe(200);
	// 목록에서 자동으로 보낸 그림은 열려 있는 감시를 쓰되 그 차례를 올리지 않는다.
	const image = new Request('http://test.invalid/w/a/scenes/sample/thumbnail?generation=one&revision=0');
	await hub.workspaceThumbnail('a', image, { scene: 'sample' });
	expect(current).toHaveBeenCalledWith('a');
	await hub.workspaceHome('c');
	expect(stopped.mock.calls).toEqual([['a']]);
	expect(await events('b')).toBe(200);
});

it('편집 화면이 스스로 청한 그림은 멈춘 감시를 다시 시작하지 않고 다른 작업 공간도 밀어내지 않는다', async () => {
	await hub.workspaceHome('a');
	await hub.workspaceHome('b');
	const image = new Request('http://test.invalid/w/a/decks/demo/picture?segment=one&beat=0&look=0123456789abcdef');
	await expect(hub.workspacePicture('a', image, 'demo')).rejects.toSatisfy((cause: unknown) => isHttpError(cause, 503));
	expect([started.mock.calls, stopped.mock.calls]).toEqual([[['a'], ['b']], [['a']]]);
	expect(await events('b')).toBe(200);
});

it('문을 통과한 뒤 감시가 멈추면 촬영 실패를 기록하지 않고 503으로 답한다', async () => {
	const reading = pause();
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		current.mockImplementationOnce(reading.wait);
		const pending = thumbnail('a');
		await reading.entered;
		await hub.workspaceHome('b');
		reading.release();
		const response = await pending.answer;
		expect(response.status).toBe(503);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(log).not.toHaveBeenCalled();
	} finally {
		reading.release();
		log.mockRestore();
	}
});
