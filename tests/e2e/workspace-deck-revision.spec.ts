/** 실제 Git과 허브에서 덱만 저장해 이미 열린 작업 공간의 목록과 표지를 확인한다. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { test } from '../helpers/library-e2e.ts';

const WAIT = 45_000;

/** 첫 저장 전에 실제 스트림이 연결되도록 응답 머리까지 기다린다. */
async function open(page: Page, base: string) {
	const connected = page.waitForResponse(base + '/events', { timeout: WAIT });
	await page.goto(base + '/decks?q=pages');
	expect((await connected).status()).toBe(200);
}

/** 화면 배율이나 초점 표시와 무관하게 카드가 실제로 받은 PNG의 픽셀을 읽는다. */
function cover(page: Page) {
	return page.locator('[data-deck-picture="pages"] [data-picture="drawn"] img').evaluate((img: HTMLImageElement) => {
		const canvas = document.createElement('canvas');
		canvas.width = img.naturalWidth;
		canvas.height = img.naturalHeight;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('표지를 읽을 수 없습니다.');
		context.drawImage(img, 0, 0);
		return canvas.toDataURL();
	}, undefined, { timeout: WAIT });
}

test('한 번 저장하면 열린 카드와 아직 읽는 목록 모두 새 제목과 표지를 보이고 첫 삭제도 놓치지 않는다', async ({ page, context, library }) => {
	test.setTimeout(120_000);
	const { root } = library.repo;
	const hub = await library.start();
	const cli = async (cwd: string, ...args: string[]) => {
		const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
		expect(result.code, result.output + hub.output()).toBe(0);
	};
	await cli(dirname(root), 'try', 'paper');
	const draft = root + '.workspaces/paper';
	const base = hub.url + '/w/paper';
	const folder = join(draft, 'decks/pages');
	const file = join(folder, 'deck.json');
	const deck = JSON.parse(await readFile(file, 'utf8'));
	const title = page.getByTestId('deck-present');
	const list = page.getByTestId('deck-list');
	let reads = 0;
	page.on('request', (request) => {
		if (request.url() === base + '/decks.json') reads++;
	});
	await open(page, base);
	await expect(title).toHaveText(deck.title);
	const generation = await list.getAttribute('data-generation');
	const before = await cover(page);
	await title.focus();

	// 첫 응답은 새 판을 그린 뒤에, 두 번째는 알림 처리 후 뼈대 높이를 확인한 뒤에 내준다.
	const slow = await context.newPage();
	const release = Promise.withResolvers<void>();
	const releaseNew = Promise.withResolvers<void>();
	const late = Promise.withResolvers<void>();
	const held = Promise.withResolvers<void>();
	let slowReads = 0;
	await slow.route(base + '/decks.json', async (route) => {
		if (++slowReads > 1) {
			await releaseNew.promise;
			return route.continue();
		}
		const response = await route.fetch();
		held.resolve();
		await release.promise;
		// 브라우저가 앞 요청을 이미 취소했으면 그 요청에는 응답할 수 없다.
		if (!route.request().failure()) await route.fulfill({ response });
		late.resolve();
	});
	try {
		await open(slow, base);
		await held.promise;
		const skeleton = slow.getByTestId('deck-skeleton').locator('li').first();
		const height = await skeleton.evaluate((el) => el.getBoundingClientRect().height);
		deck.title = '세포 자동자의 규칙과 무늬';
		deck.segments[0].props.title = '한 칸에서 시작한 무늬';
		await writeFile(file, JSON.stringify(deck));
		await cli(draft, 'save');
		await expect(title).toHaveText(deck.title, { timeout: WAIT });
		await expect(title).toBeFocused();
		await expect(list).toHaveAttribute('data-generation', generation ?? '');
		await expect.poll(async () => (await cover(page)) !== before, { timeout: WAIT }).toBe(true);
		expect(reads).toBe(2);
		await expect.poll(() => slowReads, { timeout: WAIT }).toBe(2);
		expect(await skeleton.evaluate((el) => el.getBoundingClientRect().height)).toBe(height);
		releaseNew.resolve();
		await expect(slow.getByTestId('deck-present')).toHaveText(deck.title, { timeout: WAIT });
		const cardHeight = await slow.getByTestId('deck-card').evaluate((el) => el.getBoundingClientRect().height);
		expect(Math.abs(cardHeight - height)).toBeLessThanOrEqual(1);
	} finally {
		releaseNew.resolve();
		release.resolve();
	}
	await late.promise;
	await expect(slow.getByTestId('deck-present')).toHaveText(deck.title);
	expect((await cover(slow)) === (await cover(page))).toBe(true);

	// 새 탭에서는 삭제가 첫 알림이다. 필터에 남을 덱이 없어야 한다.
	const fresh = await context.newPage();
	await open(fresh, base);
	await expect(fresh.getByTestId('deck-present')).toHaveText(deck.title);
	await rename(folder, join(dirname(root), 'put-aside'));
	await cli(draft, 'save');
	for (const tab of [fresh, page, slow]) await expect(tab.getByTestId('deck-list-no-match')).toBeVisible({ timeout: WAIT });
	expect(reads).toBe(3);
});
