/** 첫 목록과 알림 연결의 순서를 바꿔도 빠진 변경이나 중복 조회가 없어야 한다. */
import { writeFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { FOURTH, judgment, test } from '../helpers/library-e2e.ts';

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
