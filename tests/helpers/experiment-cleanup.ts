/** 동기화 없는 기기의 실제 정리 일정과 키보드로 여는 삭제 이력을 확인한다. */
import { writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { webkit } from 'playwright';
import { axe } from './hub-screen.ts';
import { startHub } from './hub.ts';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';

export const interval = 250;
export const retention = 5_000;
export type Deletion = { category: 'media' | 'trash-ref'; name: string; deletedAt: string };

/** 이전 서버의 관리 사본, 기기 데이터 및 캐시를 그대로 물려받는다. */
export function startCleanup(content: string, store: string) {
	const home = dirname(content);
	return startHub({
		content, cacheDir: join(home, 'cache'),
		env: {
			HOME: home, XDG_CONFIG_HOME: join(home, 'config'), GIT_CONFIG_GLOBAL: devNull,
			GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
			pnpm_config_offline: 'true', PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())),
			HUB_DATA_DIR: join(home, 'data'), HUB_AUTOSAVE_MS: '120000', HUB_TEST_PAGES: '',
			HUB_MEDIA_STORE: store, HUB_CLEANUP_INTERVAL_MS: String(interval), HUB_TEST_CLEANUP_RETENTION_MS: String(retention)
		}
	});
}

/** 실제 전송을 시작한 뒤 완료하지 않은 상태에서 서버를 재시작할 수 있도록 CLI 요청을 단계별로 보낸다. */
export async function transfer(
	url: string, action: 'media-begin' | 'media-cancel',
	cursor: { branch: string; checkout: { repository: string; commit: string }; token: string }
) {
	const reply = await fetch(url + '/api/hub/transfer', {
		method: 'POST', headers: { origin: url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION },
		body: JSON.stringify({ action, ...cursor })
	});
	expect(await reply.json()).toEqual({ state: 'media-ready' });
	expect(reply.status).toBe(200);
}

/** 서버가 동기화 없이 실제 삭제를 기록한 시각과 상대 이름을 읽는다. */
export async function history(url: string): Promise<Deletion[]> {
	const response = await fetch(url + '/api/hub/sync');
	expect(response.status).toBe(200);
	const snapshot = await response.json();
	expect(snapshot.sync).toBeNull();
	return snapshot.cleanup.entries;
}

/** 시각·분류·이름의 대응과 모든 행 수, 초점 복귀, 작은 폭의 넘침 및 접근성을 확인한다. */
export async function checkHistory(page: Page, url: string, info: TestInfo, entries: Deletion[]) {
	const sizes = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
	const schemes = ['light', 'dark'] as const;
	const screens = sizes.flatMap((viewport) => schemes.map((colorScheme) => ({ viewport, colorScheme })));
	for (const { viewport, colorScheme } of screens) {
		const key = (entries.length ? 'after-' : 'before-') + viewport.width + '-' + colorScheme;
		await page.emulateMedia({ colorScheme });
		await page.setViewportSize(viewport);
		await page.goto(url + '/decks?view=table');
		const trigger = page.getByRole('button', { name: '정리 기록', exact: true });
		await expect(trigger).toBeVisible();
		await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
		await expect(page.getByRole('button', { name: /동기화 상태/ })).toHaveCount(0);
		const tab = info.project.name === 'webkit' ? 'Alt+Tab' : 'Tab';
		for (let i = 0; i < 30 && !await trigger.evaluate((el) => el === document.activeElement); i++) {
			await page.keyboard.press(tab);
		}
		await expect(trigger).toBeFocused();
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: '정리 기록' });
		await expect(dialog.getByRole('heading', { name: '정리 기록' })).toBeFocused();
		await expect(dialog.getByRole('tablist')).toHaveCount(0);
		await expect(dialog.getByRole('button', { name: '지금 동기화' })).toHaveCount(0);
		const table = dialog.getByRole('table', { name: '자동 정리 기록' });
		const empty = dialog.getByText('아직 삭제한 항목이 없습니다.');
		if (!entries.length) {
			await expect(empty).toBeVisible();
			await expect(table).toHaveCount(0);
		} else {
			await expect(dialog.getByText('이 기기에서 삭제한 항목 ' + entries.length + '개 · 한국 시간')).toBeVisible();
			await expect(table.getByRole('row')).toHaveCount(entries.length + 1);
			for (const entry of entries) {
				const row = table.getByRole('row').filter({ hasText: entry.name });
				await expect(row.getByRole('cell', { name: entry.category === 'media' ? '그림·영상' : '버린 실험' })).toBeVisible();
				await expect(row.locator('time')).toHaveAttribute('datetime', entry.deletedAt);
			}
		}
		await page.evaluate(async () => { await document.fonts.ready; });
		await page.screenshot({ path: info.outputPath(key + '.png'), animations: 'disabled' });
		const overflow = await dialog.evaluate((el) => Math.max(document.documentElement.scrollWidth - innerWidth,
			...[el, ...el.querySelectorAll('td')].map((item) => item.scrollWidth - item.clientWidth)));
		const violations = await axe(page);
		await writeFile(info.outputPath(key + '.json'), JSON.stringify({
			viewport, colorScheme, dpr: await page.evaluate(() => devicePixelRatio), dialog: await dialog.boundingBox(),
			content: await (entries.length ? table : empty).boundingBox(), overflow, violations,
			summary: entries.length ? await dialog.getByText('이 기기에서 삭제한 항목', { exact: false }).boundingBox() : null
		}, null, 2));
		expect(overflow).toBe(0);
		expect(violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(trigger).toBeFocused();
	}
}
