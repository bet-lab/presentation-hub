import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { bakeProbe, PROBE_TITLE, type BakedProbe } from '../helpers/bake-probe.ts';

// jsdom 은 모듈 스크립트를 돌리지 않으므로 구운 HTML 을 실제 브라우저에서 file:// 로 연다.
// 굽기는 시험마다 시험용 내용을 리포 밖에 복사해 설치하고 빌드하므로 시간을 넉넉히 둔다.

let baked: BakedProbe | undefined;

test.afterEach(async () => {
	await baked?.cleanup();
	baked = undefined;
});

test('sceneIds 와 data.scene 을 sample-card 로 구운 inline HTML 을 file:// 로 열면 그 장면이 그린 글이 보인다', async ({ page }) => {
	test.setTimeout(120_000);
	baked = await bakeProbe({ mode: 'inline', inlineVideo: 'blob', scene: 'sample-card' });
	await page.goto(pathToFileURL(baked.html).href);
	const title = page.locator('article.card h2');
	await expect(title).toBeVisible();
	await expect(title).toHaveText(PROBE_TITLE);
	await expect(page.getByTestId('boot-error')).toHaveCount(0);
});

test('sceneIds 를 sample-card 와 title 로, data.scene 을 title 로 구우면 title 이 그린 글이 보인다', async ({ page }) => {
	test.setTimeout(120_000);
	baked = await bakeProbe({ mode: 'inline', inlineVideo: 'data', scene: 'title', sceneIds: ['sample-card', 'title'] });
	await page.goto(pathToFileURL(baked.html).href);
	const title = page.locator('.title h1');
	await expect(title).toBeVisible();
	await expect(title).toHaveText(PROBE_TITLE);
	await expect(page.locator('article.card')).toHaveCount(0);
	await expect(page.getByTestId('boot-error')).toHaveCount(0);
});

test('data.scene 이 sceneIds 에 없는 id(no-such-scene, constructor)면 까닭이 보이고 장면은 그려지지 않는다', async ({ page }) => {
	test.setTimeout(120_000);
	for (const scene of ['no-such-scene', 'constructor']) {
		baked = await bakeProbe({ mode: 'inline', inlineVideo: 'data', scene, sceneIds: ['sample-card'] });
		await page.goto(pathToFileURL(baked.html).href);
		const error = page.getByTestId('boot-error');
		await expect(error).toBeVisible();
		await expect(error).toContainText(scene);
		await expect(page.locator('article.card')).toHaveCount(0);
		await expect(page.locator('[data-testid="probe-stage"] > *')).toHaveCount(0);
		await baked.cleanup();
		baked = undefined;
	}
});
