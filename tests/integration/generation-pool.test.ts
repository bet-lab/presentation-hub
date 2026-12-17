import { isHttpError } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGenerationPool, type GenerationPool } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';

// 작업 공간마다 감시 빌드를 돌리는 풀. 실제 빌더(build/builder.js)로 돈다. 내용은 리포 밖 복사본이고 세대 캐시도 새 임시 폴더다.
// 이름들이 같은 내용 폴더를 가리키고 캐시를 함께 쓰므로, 첫 빌드 뒤로는 캐시의 세대를 그대로 쓴다.

// 풀이 작업 공간마다 감시 빌드를 몇 번 만드는지 센다. 동작은 그대로다
const made = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../src/slices/stage-build/watch.server.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../src/slices/stage-build/watch.server.ts')>();
	return {
		...original,
		createGenerations: (...args: Parameters<typeof original.createGenerations>) => {
			made.count += 1;
			return original.createGenerations(...args);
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

	afterAll(async () => {
		await pool.close();
		await cache.cleanup();
		await content.cleanup();
	});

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
});
