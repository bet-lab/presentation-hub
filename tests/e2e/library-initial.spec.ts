/** 첫 목록과 알림 연결의 순서를 바꿔도 빠진 변경이나 중복 조회가 없어야 한다. */
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { FOURTH, judgment, SITE, test, tile } from '../helpers/library-e2e.ts';

const memo = (page: Page) => judgment(page).getByRole('textbox', { name: '메모' });

test('첫 인사와 함께 연 참고 목록은 새 탭과 새로고침에서 각각 한 번 읽는다', async ({ page, library }, info) => {
	info.setTimeout(90_000);
	const { url } = await library.start();
	// 처음 빌드가 내보낸 갱신과 이미 열린 허브의 인사를 분리한다.
	expect((await page.request.get(url + '/decks.json')).ok()).toBe(true);
	const api = url + '/api/library';
	const timings = [];
	const requests: string[] = [];
	const responses: number[] = [];
	let start = 0;
	page.on('request', (request) => {
		if (request.method() === 'GET' && request.url() === api) requests.push(request.url());
	});
	page.on('response', (response) => {
		if (response.url() === api) responses.push(Date.now() - start);
	});
	for (const kind of ['open', 'reload']) {
		requests.length = responses.length = 0;
		const events = page.waitForResponse(url + '/events');
		start = Date.now();
		if (kind === 'open') await page.goto(url + FOURTH, { waitUntil: 'domcontentloaded' });
		else await page.reload({ waitUntil: 'domcontentloaded' });
		expect((await events).status()).toBe(200);
		await expect(memo(page)).toBeEnabled({ timeout: 30_000 });
		timings.push({ kind, responses: [...responses], panel: Date.now() - start, gets: requests.length });
		expect.soft(requests, kind).toEqual([api]);
	}
	await writeFile(info.outputPath('first-fetch.json'), JSON.stringify(timings, null, 2));
});

/** 화면의 메모와 다른 파일을 같은 허브에서 고쳐 목록에 반영될 때까지 확인한다. */
async function favorite(page: Page, origin: string, value: boolean) {
	const url = origin + '/api/library/items/' + SITE;
	const tag = (await page.request.get(url)).headers().etag;
	const saved = await page.request.put(url, { headers: { origin, 'if-match': tag }, data: { favorite: value } });
	expect(saved.status()).toBe(204);
}

test.describe('첫 조회와 구독 사이의 갱신', () => {
	test.beforeEach(async ({ library }, info) => {
		info.setTimeout(120_000);
		await unlink(join(library.repo.root, 'scenes/sample-card/preview.json'));
		await library.repo.git('commit', '-qam', '참고 저장용 내용');
	});

	test('알림이 막혀도 첫 목록을 열고 구독 직전과 직후의 저장이 모두 보인다', async ({ page, library }) => {
		const { url } = await library.start();
		const api = url + '/api/library';
		const gets: string[] = [];
		page.on('request', (request) => { if (request.url() === api) gets.push(request.url()); });
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		await page.route(url + '/events', async (route) => {
			held.resolve();
			await release.promise;
			await route.continue();
		});
		const field = memo(page);
		const entry = tile(page, SITE);
		try {
			await page.goto(url + FOURTH, { waitUntil: 'domcontentloaded' });
			await held.promise;
			await field.fill('연결을 기다리며 쓴 메모');
			await field.press('ArrowLeft');
			await favorite(page, url, true);
			await expect(entry).not.toContainText('즐겨찾기');
			expect(gets).toHaveLength(1);
		} finally {
			release.resolve();
		}
		await expect(entry).toContainText('즐겨찾기', { timeout: 30_000 });
		expect(gets).toHaveLength(2);
		await favorite(page, url, false);
		await expect(entry).not.toContainText('즐겨찾기', { timeout: 30_000 });
		expect(gets).toHaveLength(3);
		await expect(field).toBeFocused();
		await expect(field).toHaveValue('연결을 기다리며 쓴 메모');
		expect(await field.evaluate((node: HTMLTextAreaElement) => node.selectionStart)).toBe('연결을 기다리며 쓴 메모'.length - 1);
	});

	test('첫 응답을 붙잡은 동안 실제 알림이 오면 먼저 새 판을 열고 늦은 응답으로 되돌리지 않는다', async ({ page, library }) => {
		const { url } = await library.start();
		expect((await page.request.get(url + '/decks.json')).ok()).toBe(true);
		const api = url + '/api/library';
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let requests = 0;
		await page.route(api, async (route) => {
			if (++requests > 1) return route.continue();
			const response = await route.fetch();
			held.resolve();
			await release.promise;
			await route.fulfill({ response });
		});
		const events = page.waitForResponse(url + '/events');
		try {
			await page.goto(url + FOURTH, { waitUntil: 'domcontentloaded' });
			await held.promise;
			expect((await events).status()).toBe(200);
			await favorite(page, url, true);
			await expect(tile(page, SITE)).toContainText('즐겨찾기', { timeout: 30_000 });
			await memo(page).fill('새 판에서 쓴 메모');
			const late = page.waitForResponse(api);
			release.resolve();
			await (await late).finished();
		} finally {
			release.resolve();
		}
		await expect(memo(page)).toBeFocused();
		await expect(memo(page)).toHaveValue('새 판에서 쓴 메모');
		await expect(tile(page, SITE)).toContainText('즐겨찾기');
		expect(requests).toBe(2);
	});
});
