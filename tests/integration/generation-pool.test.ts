import { isHttpError } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGenerationPool, type GenerationPool } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';

// 작업 공간마다 감시 빌드를 돌리는 풀. 실제 빌더(build/builder.js)로 돈다. 내용은 리포 밖 복사본이고 세대 캐시도 새 임시 폴더다.
// 이름들이 같은 내용 폴더를 가리키고 캐시를 함께 쓰므로, 첫 빌드 뒤로는 캐시의 세대를 그대로 쓴다.

// 풀이 작업 공간마다 감시 빌드를 몇 번 만드는지와 닫기가 감시에 닿은 횟수를 센다. failClose 가 0 보다 크면 그만큼 닫기가
// 감시에 닿지 않고 던진다(감시는 그대로 돈다). 그 밖의 동작은 그대로다
const made = vi.hoisted(() => ({ count: 0, closed: 0, failClose: 0 }));
vi.mock('../../src/slices/stage-build/watch.server.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../src/slices/stage-build/watch.server.ts')>();
	return {
		...original,
		createGenerations: (...args: Parameters<typeof original.createGenerations>) => {
			made.count += 1;
			const generations = original.createGenerations(...args);
			return {
				...generations,
				close: async () => {
					if (made.failClose > 0) {
						made.failClose -= 1;
						throw new Error('감시를 닫지 못했다');
					}
					made.closed += 1;
					await generations.close();
				}
			};
		}
	};
});

/** 알림 스트림을 읽는다. 받은 글을 모아 두고, 조건이 맞거나 스트림이 끝날 때까지 기다린다 */
function reader(response: Response): { until(found: (text: string) => boolean): Promise<string>; ended(): Promise<string> } {
	const body = response.body;
	if (body === null) throw new Error('알림 응답에 본문이 없다');
	const stream = body.getReader();
	const decoder = new TextDecoder();
	let text = '';
	let done = false;
	const step = async (): Promise<void> => {
		const chunk = await stream.read();
		if (chunk.done) done = true;
		else text += decoder.decode(chunk.value, { stream: true });
	};
	return {
		until: async (found) => {
			while (!found(text)) {
				if (done) throw new Error(`알림 스트림이 끝났다: ${JSON.stringify(text)}`);
				await step();
			}
			return text;
		},
		ended: async () => {
			while (!done) await step();
			return text;
		}
	};
}

const hasBuild = (text: string): boolean => text.includes('event: build\n');

describe('createGenerationPool', () => {
	let content: { root: string; cleanup(): Promise<void> };
	let cache: { dir: string; cleanup(): Promise<void> };
	let pool: GenerationPool;

	beforeAll(async () => {
		content = await copyExampleContent();
		cache = await tempDir('ph-pool-cache-');
		pool = createGenerationPool({ settings: { hubRoot: HUB, cacheDir: cache.dir }, builderJs: BUILDER });
	});

	afterAll(() => cleanAll([() => pool.close(), () => cache.cleanup(), () => content.cleanup()]));

	it('같은 이름을 두 번 시작해도 감시 빌드는 하나이고, current 는 그 첫 빌드의 세대를 준다', async () => {
		const before = made.count;
		expect(await pool.start({ name: 'alpha', contentRoot: content.root })).toEqual({ ok: true });
		expect(await pool.start({ name: 'alpha', contentRoot: content.root })).toEqual({ ok: true });
		expect(made.count - before).toBe(1);
		const current = await pool.current({ name: 'alpha' });
		expect(current.lastBuild?.ok, JSON.stringify(current.lastBuild)).toBe(true);
		expect(current.generation?.manifest.id).toMatch(/^[0-9a-f]{16}$/);
	});

	it('시작하지 않은 이름의 events 는 본문 없는 204 이다', async () => {
		const response = pool.events({ name: 'never' });
		expect(response.status).toBe(204);
		expect(response.body).toBeNull();
	});

	it('따라잡기는 앞 세대를 그대로 두고 감시 한도에서 밀렸다 다시 열 때도 빌드를 멈춘다', async () => {
		const entry = { name: 'catchup', contentRoot: content.root };
		await pool.start(entry);
		const before = await pool.current(entry);
		expect(before.generation).not.toBeNull();
		await pool.pause(entry.name);
		expect(await pool.current(entry)).toEqual(before);
		await pool.stop(entry);
		await pool.start(entry);
		expect(await pool.current(entry)).toEqual({ generation: null, lastBuild: null });
		await pool.resume(entry.name);
		await expect.poll(async () => (await pool.current(entry)).generation?.manifest.id, { timeout: 30_000 })
			.toBe(before.generation?.manifest.id);
		await pool.stop(entry);
	});

	it('따라잡기가 덱을 쓰기 전에는 이미 시작한 파일 읽기를 기다리고 새 읽기는 작업 사본에서 막는다', async () => {
		const entry = { name: 'reading', contentRoot: content.root };
		await pool.start(entry);
		const opened = Promise.withResolvers<void>();
		const done = Promise.withResolvers<void>();
		const reading = pool.read(entry, async (_, root) => {
			opened.resolve();
			await done.promise;
			return root;
		});
		await opened.promise;
		let writing = false;
		const pause = pool.pause(entry.name).then(() => { writing = true; });
		try {
			await expect(pool.read(entry, async (_, root) => root)).rejects.toMatchObject({ status: 503 });
			expect(writing).toBe(false);
		} finally {
			done.resolve();
			await pause;
		}
		expect(await reading).toBe(content.root);
		expect(writing).toBe(true);
		await pool.stop(entry);
	});

	it('시작하지 않은 이름의 current 는 503 을 던진다', async () => {
		const thrown = await pool.current({ name: 'never' }).then(
			() => null,
			(error: unknown) => error
		);
		expect(isHttpError(thrown, 503)).toBe(true);
	});

	it('첫 빌드를 기다리는 사이에 멈춘 이름의 current 는 빈 세대 대신 503 을 던진다', async () => {
		await pool.start({ name: 'epsilon', contentRoot: content.root });
		// 빌더 프로세스가 아직 돌기 전에 멈춘다. 멈추면 첫 빌드가 끊기고 기다리던 쪽이 풀린다
		const waiting = pool.current({ name: 'epsilon' }).then(
			() => null,
			(error: unknown) => error
		);
		await pool.stop({ name: 'epsilon' });
		expect(isHttpError(await waiting, 503)).toBe(true);
	});

	it('시작한 이름의 events 는 빌드 알림을 흘리고, stop 하면 그 스트림이 끝나고 events 는 204 가 된다', async () => {
		await pool.start({ name: 'beta', contentRoot: content.root });
		const response = pool.events({ name: 'beta' });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		const stream = reader(response);
		// 인사로 지금 세대의 성공 알림이 온다
		const text = await stream.until(hasBuild);
		expect(text).toContain('"ok":true');

		await pool.stop({ name: 'beta' });
		await stream.ended();
		expect(pool.events({ name: 'beta' }).status).toBe(204);
		const thrown = await pool.current({ name: 'beta' }).then(
			() => null,
			(error: unknown) => error
		);
		expect(isHttpError(thrown, 503)).toBe(true);
		// 없는 이름의 stop 은 아무것도 하지 않는다
		await pool.stop({ name: 'beta' });
		await pool.stop({ name: 'never' });
	});

	it('닫은 풀은 새 이름을 시작하지 않는다', async () => {
		const closed = createGenerationPool({ settings: { hubRoot: HUB, cacheDir: cache.dir }, builderJs: BUILDER });
		await closed.close();
		const before = made.count;
		const started = await closed.start({ name: 'zeta', contentRoot: content.root });
		// 시험이 실패해 감시가 생겼으면 걷는다
		await closed.stop({ name: 'zeta' });
		expect(started.ok).toBe(false);
		expect(made.count).toBe(before);
		expect(closed.events({ name: 'zeta' }).status).toBe(204);
	});

	it('closeStreams 는 모든 작업 공간의 스트림을 닫고 감시는 그대로 둔다', async () => {
		await pool.start({ name: 'gamma', contentRoot: content.root });
		await pool.start({ name: 'delta', contentRoot: content.root });
		const streams = [reader(pool.events({ name: 'gamma' })), reader(pool.events({ name: 'delta' }))];
		for (const stream of streams) await stream.until(hasBuild);

		pool.closeStreams();
		for (const stream of streams) await stream.ended();
		// 감시와 세대는 남아 있다
		expect((await pool.current({ name: 'gamma' })).generation).not.toBeNull();
		expect((await pool.current({ name: 'delta' })).generation).not.toBeNull();
	});

	it('닫기에 실패한 감시를 잊지 않고, 그 이름을 다시 stop 하면 다시 닫는다', async () => {
		await pool.start({ name: 'eta', contentRoot: content.root });
		await pool.current({ name: 'eta' });
		const closed = made.closed;
		made.failClose = 1;
		const thrown = await pool.stop({ name: 'eta' }).then(
			() => null,
			(error: unknown) => error
		);
		expect(String(thrown)).toContain('감시를 닫지 못했다');
		expect(made.closed).toBe(closed);
		// 멈추는 중인 이름은 시작하지 않은 이름으로 본다
		expect(pool.events({ name: 'eta' }).status).toBe(204);
		expect(isHttpError(await pool.current({ name: 'eta' }).then(() => null, (error: unknown) => error), 503)).toBe(true);

		await pool.stop({ name: 'eta' });
		expect(made.closed).toBe(closed + 1);
		// 닫은 것은 다시 닫지 않는다
		await pool.stop({ name: 'eta' });
		expect(made.closed).toBe(closed + 1);
	});

	it('닫기에 실패한 감시를 둔 채 같은 이름을 다시 시작하면 새로 시작하고, 다음 stop 이 둘 다 닫는다', async () => {
		await pool.start({ name: 'theta', contentRoot: content.root });
		await pool.current({ name: 'theta' });
		made.failClose = 1;
		await pool.stop({ name: 'theta' }).catch(() => undefined);
		const before = made.count;
		expect(await pool.start({ name: 'theta', contentRoot: content.root })).toEqual({ ok: true });
		expect(made.count).toBe(before + 1);
		expect(pool.events({ name: 'theta' }).status).toBe(200);

		const closed = made.closed;
		await pool.stop({ name: 'theta' });
		expect(made.closed).toBe(closed + 2);
	});

	it('닫기에 실패한 감시는 풀의 close 가 다시 닫는다', async () => {
		const own = createGenerationPool({ settings: { hubRoot: HUB, cacheDir: cache.dir }, builderJs: BUILDER });
		await own.start({ name: 'iota', contentRoot: content.root });
		await own.current({ name: 'iota' });
		made.failClose = 1;
		await own.stop({ name: 'iota' }).catch(() => undefined);
		const closed = made.closed;
		await own.close();
		expect(made.closed).toBe(closed + 1);
	});
});
