import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';

// 시험용 페이지(/test-pages/embed)는 허브 설정 HUB_TEST_PAGES 가 정확히 1 일 때만 열린다. 막는 분기는 stage-build 의 embedTestPage 다.
// 셸의 값을 물려받지 않게 허브마다 값을 적어 띄운다. 두 허브는 같은 내용과 세대 캐시를 쓴다.

let content: { root: string; cleanup(): Promise<void> };
let cache: { dir: string; cleanup(): Promise<void> };

beforeAll(async () => {
	content = await copyExampleContent();
	cache = await tempDir('ph-test-pages-');
});

afterAll(async () => {
	await content?.cleanup();
	await cache?.cleanup();
});

describe('/test-pages/embed', () => {
	it.each(['', '0', 'true'])('HUB_TEST_PAGES=%j 인 허브는 404 로 답한다', async (value) => {
		const hub = await startHub({ content: content.root, cacheDir: cache.dir, env: { HUB_TEST_PAGES: value } });
		try {
			const res = await fetch(`${hub.url}/test-pages/embed?deck=demo`);
			expect(res.status, hub.output()).toBe(404);
			await res.body?.cancel();
		} finally {
			await hub.close();
		}
	});

	it('HUB_TEST_PAGES=1 인 허브는 200 으로 답하고, 페이지가 세대의 플레이어 문서와 고른 덱을 싣는다', async () => {
		const hub = await startHub({ content: content.root, cacheDir: cache.dir, env: { HUB_TEST_PAGES: '1' } });
		try {
			const res = await fetch(`${hub.url}/test-pages/embed?deck=demo`);
			expect(res.status, hub.output()).toBe(200);
			const html = await res.text();
			expect(html).toMatch(/\/g\/[0-9a-f]{16}\/player\.html/);
			expect(html).toContain('예제 덱');
		} finally {
			await hub.close();
		}
	});
});
