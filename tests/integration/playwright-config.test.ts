import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FullConfig } from '@playwright/test';
import { afterEach, expect, it, vi } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';
import { isE2eCache } from '../helpers/e2e-server.ts';
import teardown from '../helpers/e2e-teardown.ts';

// 브라우저 시험이 함께 쓰는 서버의 환경. 셸에서 물려받은 내용 폴더와 캐시 폴더를 쓰지 않는지 설정을 읽어 본다.
// Playwright 는 서버의 환경을 { ...process.env, ...webServer.env } 로 만든다.

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	vi.resetModules();
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

it('셸이 다른 PRESENTATION_CONTENT·HUB_CACHE_DIR 를 물려줘도, 공유 서버는 예제 내용과 시험이 만든 캐시를 쓴다', async () => {
	// 설정이 실행기에서 처음 읽힐 때 만드는 값은 시험이 미리 정해 둔다. 설정이 새 임시 폴더를 만들지 않게 한다
	const cache = await tempDir('ph-e2e-cache-');
	cleanups.push(cache.cleanup);
	vi.stubEnv('PH_E2E_CACHE', cache.dir);
	const data = await tempDir('ph-e2e-data-');
	cleanups.push(data.cleanup);
	vi.stubEnv('PH_E2E_DATA', data.dir);
	vi.stubEnv('PH_E2E_SERVERS', '');
	vi.stubEnv('PH_E2E_PORT', '4321');
	vi.stubEnv('PH_E2E_WEBKIT_PORT', '4322');
	vi.stubEnv('PH_E2E_WEBKIT', '1');
	vi.stubEnv('PRESENTATION_CONTENT', '/Users/someone/private-content');
	vi.stubEnv('HUB_CACHE_DIR', '/Users/someone/Library/Caches/presentation-hub');
	vi.stubEnv('HUB_TEST_PAGES', '0');
	vi.stubEnv('HUB_DATA_DIR', '/Users/someone/private-data');
	vi.stubEnv('HUB_TEST_SKIP_BAKE', '1');
	vi.stubEnv('HUB_CAPTURE_ENGINE', 'webkit');
	vi.stubEnv('HUB_WATCH_LIMIT', '2');

	const { default: config } = await import('../../playwright.config.ts');
	const server = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer;
	const env = { ...process.env, ...server?.env };
	expect(env.PRESENTATION_CONTENT).toBe(join(HUB, 'examples/content'));
	expect(env.HUB_CACHE_DIR).toBe(cache.dir);
	expect(env.PORT).toBe('4321');
	expect(env.HUB_TEST_SKIP_BAKE).toBe('');
	expect(env.HUB_DATA_DIR).toBe(join(data.dir, 'chromium'));
	expect(env.HOST).toBe('127.0.0.1');
	// 공유 서버는 시험용 페이지(/test-pages/embed)를 연다
	expect(env.HUB_TEST_PAGES).toBe('1');
	// 촬영 엔진은 프로젝트에 맞춘다
	expect(env.HUB_CAPTURE_ENGINE).toBe('chromium');
	const webkit = Array.isArray(config.webServer) ? config.webServer[1] : undefined;
	expect(webkit?.env).toMatchObject({ HUB_CAPTURE_ENGINE: 'webkit', HUB_CACHE_DIR: cache.dir, HUB_DATA_DIR: join(data.dir, 'webkit'), PORT: '4322' });
	expect(config.projects?.find((project) => project.name === 'webkit')?.use?.baseURL).toBe(webkit?.url);
	// 작업 공간의 감시 한도도 셸의 값을 쓰지 않고 기본값이다(빈 값)
	expect(env.HUB_WATCH_LIMIT).toBe('');
});

it('WebKit 은 고르지 않으면 프로젝트와 서버를 등록하지 않는다', async () => {
	const cache = await tempDir('ph-e2e-cache-');
	cleanups.push(cache.cleanup);
	vi.stubEnv('PH_E2E_CACHE', cache.dir);
	const data = await tempDir('ph-e2e-data-');
	cleanups.push(data.cleanup);
	vi.stubEnv('PH_E2E_DATA', data.dir);
	vi.stubEnv('PH_E2E_SERVERS', '');
	vi.stubEnv('PH_E2E_PORT', '4321');
	vi.stubEnv('PH_E2E_WEBKIT_PORT', '4322');
	vi.stubEnv('PH_E2E_WEBKIT', undefined);

	const { default: config } = await import('../../playwright.config.ts');
	expect(config.projects?.map((project) => project.name)).toEqual(['chrome']);
	expect(config.webServer).toHaveLength(1);
	// 작업자는 실행기가 정한 값을 물려받는다
	expect(process.env.PH_E2E_WEBKIT).toBe('');
});

it('시험이 띄우는 허브는 바깥 환경의 촬영 엔진과 감시 한도를 물려받지 않는다', async () => {
	vi.stubEnv('HUB_CAPTURE_ENGINE', 'webkit');
	vi.stubEnv('HUB_WATCH_LIMIT', '2');
	const { hubEnv } = await import('../helpers/hub.ts');
	// 시험이 따로 주지 않으면 빈 값이라 기본값이다
	const env = hubEnv({ content: '/content' }, { port: 4321, cacheDir: '/cache', dataDir: '/data' });
	expect(env.HUB_CAPTURE_ENGINE).toBe('chromium');
	expect(env.HUB_WATCH_LIMIT).toBe('');
	expect(env.PRESENTATION_CONTENT).toBe('/content');
	expect(env.HUB_CACHE_DIR).toBe('/cache');
	expect(env.HUB_DATA_DIR).toBe('/data');
	expect(env.PORT).toBe('4321');
	// 시험이 준 값은 이긴다
	expect(hubEnv({ content: '/content', env: { HUB_CAPTURE_ENGINE: 'webkit' } }, { port: 4321, cacheDir: '/cache', dataDir: '/data' }).HUB_CAPTURE_ENGINE).toBe('webkit');
});

it('물려받은 캐시 값이 시험이 만든 폴더가 아니면 OS 임시 폴더 아래에 새로 만든 캐시를 쓴다', async () => {
	vi.stubEnv('PH_E2E_CACHE', '/Users/someone/Library/Caches/presentation-hub');
	const data = await tempDir('ph-e2e-data-');
	cleanups.push(data.cleanup);
	vi.stubEnv('PH_E2E_DATA', data.dir);
	vi.stubEnv('PH_E2E_SERVERS', '');
	vi.stubEnv('PH_E2E_PORT', '4321');
	vi.stubEnv('PH_E2E_WEBKIT_PORT', '4322');
	vi.stubEnv('PH_E2E_WEBKIT', '');

	const { default: config } = await import('../../playwright.config.ts');
	const made = process.env.PH_E2E_CACHE;
	if (made !== undefined && isE2eCache(made)) cleanups.push(() => rm(made, { recursive: true, force: true }));
	const server = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer;
	expect(made).not.toBe('/Users/someone/Library/Caches/presentation-hub');
	expect(isE2eCache(made)).toBe(true);
	expect(server?.env?.HUB_CACHE_DIR).toBe(made);
});

it('브라우저 시험이 끝나면 공유 서버의 캐시를 지우고, 자동 굽기가 남긴 비교 그림은 시험 산출물 폴더에 둔다', async () => {
	const output = await tempDir('ph-output-');
	cleanups.push(output.cleanup);
	const config = { projects: [{ outputDir: output.dir }] } as FullConfig;
	const picture = join('bake-diagnostics', 'pages', '0123abcd', 'inline-9-compare-x1y2z3', 'diff.png');
	vi.stubEnv('PH_E2E_DATA', '');

	// 그림이 없는 실행은 산출물 폴더에 아무것도 더하지 않는다
	for (const pictures of [[], [picture]]) {
		const cache = await tempDir('ph-e2e-cache-');
		cleanups.push(cache.cleanup);
		vi.stubEnv('PH_E2E_CACHE', cache.dir);
		for (const file of pictures) {
			await mkdir(dirname(join(cache.dir, file)), { recursive: true });
			await writeFile(join(cache.dir, file), '차이');
		}
		await teardown(config);
		await expect(stat(cache.dir)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(await readdir(output.dir)).toEqual(pictures.length ? ['bake-diagnostics'] : []);
	}
	expect(await readFile(join(output.dir, picture), 'utf8')).toBe('차이');
});
