import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';

// 빌드를 붙잡은 채 문서 끝, 수화, 페이지 이동과 오류 처리를 확인한다. 푼 뒤에는 실제 세대와 첫 그림을 기다린다.
const stateOf = (page: Page) => page.getByText('덱 목록을 불러오는 중입니다.', { exact: true });
const filter = (page: Page) => page.getByRole('searchbox', { name: '덱 검색' });
const first = (page: Page) => page.locator('[data-deck-id="demo"] [data-picture="drawn"]');

test('첫 덱 문서를 닫은 뒤 실제 세대를 한 번 받고, 열어 둔 주소와 테마, 팔레트와 그림을 함께 갱신한다', async ({ page, context }) => {
	test.setTimeout(120_000);
	const content = await copyExampleContent();
	const barrier = await builderBarrier();
	let hub: Hub | undefined;
	try {
		const theme = join(content.root, 'themes', 'no-surface');
		await mkdir(theme);
		await writeFile(join(theme, 'theme.css'), themeCss('no-surface', '', ['--color-surface']));
		await barrier.hold();
		hub = await startHub({
			content: content.root,
			nodeArgs: ['--import', join(HUB, 'tests/helpers/swap-builder.ts')],
			env: { PH_TEST_BUILDER: barrier.builderJs }
		});
		await barrier.started(1);

		const paths: string[] = [];
		page.on('request', (r) => paths.push(new URL(r.url()).pathname));
		const data = '/decks/__data.json';
		const firstRequest = page.waitForRequest((r) => new URL(r.url()).pathname === data);
		await page.goto(hub.url + '/');
		await firstRequest;
		await expect(page).toHaveURL(hub.url + '/decks');
		await expect(page.getByTestId('deck-skeleton')).toHaveAttribute('data-form', 'grid');
		await expect(stateOf(page)).toBeAttached();
		await expect(filter(page)).toBeDisabled();
		expect(paths).not.toContain('/events');
		expect(paths).not.toContain('/decks.json');

		const table = await context.newPage();
		await table.setViewportSize({ width: 390, height: 844 });
		await table.route('**/decks/__data.json*', (route) => route.fulfill({ status: 500, body: 'unavailable' }), { times: 1 });
		const address = hub.url + '/decks?view=table&q=demo';
		await table.goto(address);
		await expect(table.getByText('덱 목록을 불러오지 못했습니다.')).toBeVisible();
		await table.getByRole('button', { name: '다시 불러오기' }).click();
		await expect(table.getByTestId('deck-skeleton')).toHaveAttribute('data-form', 'table');
		await expect(filter(table)).toHaveValue('demo');

		const left = await context.newPage();
		const delayed = left.waitForRequest((r) => new URL(r.url()).pathname === data);
		await left.goto(hub.url + '/decks');
		await delayed;
		await left.getByRole('link', { name: '참고', exact: true }).click();
		await expect(left.getByRole('searchbox', { name: '참고 검색' })).toBeVisible();

		await barrier.open();
		await expect(table.getByTestId('deck-row').first()).toBeVisible({ timeout: 45_000 });
		await expect(table).toHaveURL(address);
		await expect(filter(table)).toHaveValue('demo');
		await expect(left).toHaveURL(hub.url + '/library');
		await expect(left.getByTestId('deck-list')).toHaveCount(0);
		await page.bringToFront();
		await expect(first(page)).toBeVisible({ timeout: 45_000 });
		await expect(page.getByTestId('deck-list')).toHaveAttribute('data-generation', /.+/);
		await expect(page.getByRole('button', { name: /^테마 오류/ })).toHaveText('테마 오류 1건');
		await page.keyboard.press('Control+k');
		// 장면은 치기 시작한 뒤에 보인다
		await page.getByRole('dialog', { name: '명령 팔레트' }).getByRole('combobox').fill('sample-card');
		await expect(page.getByRole('option', { name: 'sample-card' })).toBeVisible();
		await page.keyboard.press('Escape');
		await filter(page).fill('demo');
		await expect(page).toHaveURL(hub.url + '/decks?q=demo');
		expect(paths.filter((p) => p === '/events')).toHaveLength(1);
		await page.reload();
		await expect(first(page)).toBeVisible({ timeout: 45_000 });
		await expect(filter(page)).toHaveValue('demo');
		expect(paths.filter((p) => p === data)).toHaveLength(1);
	} finally {
		await barrier.open();
		await hub?.close();
		await barrier.cleanup();
		await content.cleanup();
	}
});

test('첫 빌드가 실패해도 목록에서 경고를 읽고, 장면을 고치면 새 세대를 따라간다', async ({ page }) => {
	test.setTimeout(120_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		const scene = join(content.root, 'scenes/sample-card/scene.ts');
		const original = await readFile(scene, 'utf8');
		await writeFile(scene, original + '\nconst broken: = ;\n');
		hub = await startHub({ content: content.root });
		const address = hub.url + '/decks?view=table&q=demo';
		await page.goto(address);
		const list = page.getByTestId('deck-list');
		const row = page.getByTestId('deck-row').first();
		await expect(row).toContainText('unknown-scene', { timeout: 45_000 });
		await expect(list).toHaveAttribute('data-generation', '');
		await expect(stateOf(page)).toHaveCount(0);
		await writeFile(scene, original);
		await expect(list).toHaveAttribute('data-generation', /.+/, { timeout: 45_000 });
		await expect(row).toBeVisible();
		await expect(row).not.toContainText('unknown-scene');
		await expect(page).toHaveURL(address);
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});
