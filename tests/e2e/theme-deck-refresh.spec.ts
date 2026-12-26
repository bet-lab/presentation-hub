/** 거절된 정지 자리와 일시적인 조회 실패를 구분하고 복원 시 같은 자리를 연다. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';
import { button } from '../helpers/library-e2e.ts';
import { PAPER, readyStage, stage, stop, WAIT } from '../helpers/theme-e2e.ts';

test('유효하지 않거나 사라진 덱은 확대 무대와 이동을 멈추고 복원하면 같은 자리에서 재개한다', async ({ page }) => {
	test.setTimeout(120_000);
	const data = await copyExampleContent();
	const hub = await startHub({ content: data.root }).catch(async (error: unknown) => {
		await data.cleanup();
		throw error;
	});
	try {
		const file = join(data.root, 'decks/pages/deck.json');
		const backup = join(data.root, 'removed.json');
		const bytes = await readFile(file, 'utf8');
		const url = hub.url + '/themes?theme=' + PAPER + '&view=pair&deck=pages&large=1&stop=1';
		const endpoint = hub.url + '/decks/pages/stops';
		const warning = page.getByRole('alert');
		await page.goto(url);
		await readyStage(page, PAPER, 1);
		for (const missing of [false, true]) {
			const refused = page.waitForResponse((r) => r.url() === endpoint && r.status() === (missing ? 404 : 422), { timeout: WAIT });
			if (missing) await rename(file, backup);
			else await writeFile(file, '{');
			await refused;
			await expect(warning).toContainText(missing ? '덱을 찾지 못했습니다' : '덱을 열 수 없습니다', { timeout: WAIT });
			await expect(stage(page)).toHaveCount(0);
			await expect(stop(page)).toBeDisabled();
			await expect(button(page, '이전 정지 자리')).toBeDisabled();
			await expect(button(page, '다음 정지 자리')).toBeDisabled();
			await page.keyboard.press('ArrowLeft');
			await expect(page).toHaveURL(url);
			if (missing) await rename(backup, file);
			else await writeFile(file, bytes);
			await readyStage(page, PAPER, 1);
			await expect(warning).toHaveCount(0);
			await expect(stop(page)).toBeEnabled();
		}
		await page.route(endpoint, (route) => route.fulfill({ status: 503 }));
		await writeFile(file, bytes.replace('세포 자동자를 알린 세 편의 글', '한 칸에서 자라는 무늬'));
		await expect(warning).toContainText('마지막으로 확인한 덱', { timeout: WAIT });
		await readyStage(page, PAPER, 1);
		await page.unroute(endpoint);
		await button(warning, '다시 불러오기').click();
		await expect(warning).toHaveCount(0, { timeout: WAIT });
		await readyStage(page, PAPER, 1);
		await expect(page).toHaveURL(url);
	} finally {
		await hub.close();
		await data.cleanup();
	}
});
