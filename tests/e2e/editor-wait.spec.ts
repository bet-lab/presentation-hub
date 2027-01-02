import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 첫 세대가 없는 동안 연 편집 화면. 까닭을 알리고, 세대가 생기면 새로 고치지 않아도 편집기가 열린다.
const WAIT = { timeout: 60_000 };
const reconnect = (page: Page) => page.getByRole('button', { name: '다시 연결' });
const opened = (page: Page) => expect(page.locator('[data-save-status]')).toHaveText('저장됨', WAIT);

test('첫 빌드가 시간이 모자라 끊기면 다시 시도하는 중임을 알리고, 끝나면 편집기를 연다', async ({ page }) => {
	test.setTimeout(150_000);
	const content = await copyExampleContent();
	const tmp = await tempDir('ph-slow-builder-');
	let hub: Hub | undefined;
	try {
		const [builderJs, slow] = [join(tmp.dir, 'builder.mjs'), join(tmp.dir, 'slow')];
		const reply = { ok: false, errors: [{ rule: 'builder', scene: null, message: '제한 시간을 넘겼다' }], interrupted: 'timeout' };
		await writeFile(builderJs, `import { existsSync } from 'node:fs';
if (existsSync(${JSON.stringify(slow)})) process.stdout.write(${JSON.stringify(JSON.stringify(reply) + '\n')});
else await import(${JSON.stringify(BUILDER)});
`);
		await writeFile(slow, '');
		hub = await startHub({
			content: content.root, nodeArgs: ['--import', join(HUB, 'tests/helpers/swap-builder.ts')], env: { PH_TEST_BUILDER: builderJs }
		});
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(hub.url + '/decks/demo/edit');
		const wait = page.getByRole('status').filter({ hasText: '허브가 다시 시도하고 있습니다. 준비되면 화면이 저절로 열립니다.' });
		await expect(wait).toContainText('슬라이드를 준비하는 데 시간이 오래 걸립니다.', WAIT);
		await expect(reconnect(page)).toHaveCount(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
		await rm(slow);
		await opened(page);
		await expect(wait).toHaveCount(0);
	} finally {
		await hub?.close();
		await tmp.cleanup();
		await content.cleanup();
	}
});

test('장면 코드의 오류로 첫 빌드가 거절되면 오류를 보이고, 고치면 편집기를 연다. 연 뒤의 거절은 편집을 가리지 않는다', async ({ page }) => {
	test.setTimeout(150_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		const scene = join(content.root, 'scenes/sample-card/scene.ts');
		const original = await readFile(scene, 'utf8');
		const broken = original + '\nconst broken: = "적은 코드";\n';
		await writeFile(scene, broken);
		hub = await startHub({ content: content.root });
		// 목록에서 건너온 편집 화면은 목록과 연결을 나눠 써서 앞서 온 알림을 듣지 못한다. 그래도 까닭을 보인다
		await page.goto(hub.url + '/decks');
		await page.locator('a[href="/decks/demo/edit"]').first().click();
		const refused = page.getByRole('alert').filter({ hasText: '오류가 있어 슬라이드를 준비하지 못했습니다. 오류를 고치면 화면이 저절로 열립니다.' });
		await expect(refused).toBeVisible(WAIT);
		await expect(refused.getByRole('listitem').first()).toContainText('sample-card');
		await expect(refused.getByRole('listitem').first()).toContainText('scenes/sample-card/scene.ts:');
		await expect(refused).not.toContainText('적은 코드');
		expect(await (await page.request.get(hub.url + '/decks/demo/edit')).text()).toContain('오류가 있어 슬라이드를 준비하지 못했습니다.');
		const lost = await page.context().newPage();
		await lost.goto(hub.url + '/decks/nowhere/edit');
		await expect(lost.getByTestId('lost')).toContainText('없는 덱입니다.');
		await expect(lost.getByText('저절로 열립니다')).toHaveCount(0);
		await lost.close();
		await expect(reconnect(page)).toHaveCount(0);
		await writeFile(scene, original);
		await opened(page);
		await expect(refused).toHaveCount(0);

		const said = page.evaluate((url) => new Promise((resolve) => {
			const source = new EventSource(url);
			source.addEventListener('build', (event) => {
				if (!event.data.includes('"ok":false')) return;
				source.close();
				resolve(true);
			});
		}), hub.url + '/events');
		await writeFile(scene, broken);
		await said;
		await expect(page.locator('[data-save-status]')).toHaveText('저장됨');
		await expect(refused).toHaveCount(0);
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});
