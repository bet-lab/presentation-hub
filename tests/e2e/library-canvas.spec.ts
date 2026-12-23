/** 목록이 실제로 갱신된 뒤에도 같은 캔버스의 읽던 자리가 남는지 본다. */
import { appendFile, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { detail, judgment, loaded, SITE, test, tile } from '../helpers/library-e2e.ts';

test('판정과 진술 저장은 캔버스를 유지하고 HTML이나 스크립트를 반영할 때만 한 번 다시 연다', async ({ page, library }, info) => {
	info.setTimeout(180_000);
	const { repo } = library;
	await unlink(join(repo.root, 'scenes/sample-card/preview.json'));
	await repo.git('commit', '-qam', '참고 판정용 내용');
	const draft = await repo.addWorktree('patterns', 'patterns');
	const folder = join(draft, 'library/taste/rule-30');
	const { url } = await library.start();
	const api = url + '/api/library';
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.url().startsWith(api + '/taste/rule-30/')) requests.push(request.url().slice(api.length));
	});
	await page.goto(url + '/library?item=taste-rule-30&piece=generations');
	const frame = detail(page).locator('iframe');
	const canvas = frame.contentFrame();
	const main = canvas.locator('main');
	const memo = judgment(page).getByRole('textbox', { name: '메모' });
	await expect(memo).toBeEnabled();
	await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
	await loaded(canvas.getByRole('img'));
	const scroll = await main.evaluate(() => { window.scrollTo(0, 64); return window.scrollY; });
	expect(scroll).toBeGreaterThan(0);
	const original = await frame.elementHandle();

	/** 다른 곳에서 저장한다. 열린 화면에 새 값이 표시돼야 알림과 목록 재조회가 끝난 것이다. */
	async function save(path: string, data: Record<string, unknown>) {
		const target = api + '/' + path;
		const tag = (await page.request.get(target)).headers().etag;
		const response = await page.request.put(target, { headers: { origin: url, 'if-match': tag }, data });
		expect(response.status()).toBe(204);
	}

	await save('items/' + SITE, { favorite: true });
	await expect(tile(page, SITE)).toContainText('즐겨찾기');
	await save('items/taste-rule-30', { marks: { note: '무늬의 방향' } });
	await expect(memo).toHaveValue('무늬의 방향');
	await save('statements/image', { state: 'confirmed' });
	await expect(page.getByRole('article', { name: /차트에서 먼저/ })).toContainText('확인됨');
	const retained = await original.evaluate((node) => node.isConnected);
	const afterScroll = await main.evaluate(() => window.scrollY);
	await writeFile(info.outputPath('saved.json'), JSON.stringify({ requests, retained, scroll, afterScroll }, null, 2));
	expect(requests).toHaveLength(2);
	expect(retained).toBe(true);
	expect(afterScroll).toBe(scroll);

	/** 항목 JSON과 조각은 그대로 두고 한 파일만 바꿔도 열린 화면에 새 판이 와야 한다. */
	async function land(message: string) {
		await gitIn(draft)('commit', '-qam', message);
		const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, 'land', 'patterns'], dirname(repo.root));
		expect(result.code, result.output).toBe(0);
	}
	await appendFile(join(folder, 'canvas.js'), '\ncanvas.querySelector("h1").textContent = "무늬가 자라는 방향";\n');
	await land('무늬의 제목 변경');
	await expect(main.locator('h1')).toHaveText('무늬가 자라는 방향', { timeout: 45_000 });
	expect(requests).toHaveLength(4);
	const html = join(folder, 'index.html');
	await writeFile(html, (await readFile(html, 'utf8')).replace('한 칸이 만든 121줄', '121세대의 무늬'));
	await land('세대의 제목 변경');
	await expect(main.getByRole('heading', { name: '121세대의 무늬' })).toBeVisible({ timeout: 45_000 });
	await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
	await writeFile(info.outputPath('landed.json'), JSON.stringify(requests, null, 2));
	expect(requests).toHaveLength(6);
	const scripts = requests.filter((path) => path.includes('/canvas.js?v='));
	expect(new Set(scripts).size).toBe(3);
});
