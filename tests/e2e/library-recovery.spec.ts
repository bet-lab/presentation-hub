/** 실제 임시 Git과 허브를 쓰고, 알림 프록시의 502만 요청 경계에서 재현한다. */
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { onNextWrite, readsOf } from '../helpers/hub-screen.ts';
import { button, clipboard, judgment, SITE, test, tile } from '../helpers/library-e2e.ts';

const memo = (page: Page) => judgment(page).getByRole('textbox', { name: '메모' });
const asset = 'asset-rule-90';
const address = '/library?item=' + asset;

test.beforeEach(async ({ library }, info) => {
	info.setTimeout(120_000);
	await unlink(join(library.repo.root, 'scenes/sample-card/preview.json'));
	await library.repo.git('commit', '-qam', '참고 화면 복구 시험');
});

test('502로 끝난 알림을 다시 열 때 바뀐 판을 읽고, 남은 초안과 초점은 그대로 둔다', async ({ page, library }) => {
	const hub = await library.start();
	let offline = true;
	let failed = 0;
	let writes = 0;
	page.on('request', (request) => { if (request.method() === 'PUT') writes++; });
	await page.route('**/events', (route) => {
		if (!offline) return route.continue();
		failed++;
		return route.fulfill({ status: 502, body: 'Bad Gateway' });
	});
	await page.goto(hub.url + address);
	await memo(page).fill('끊긴 동안 쓴 글');
	await memo(page).press('ArrowLeft');
	const cursor = await memo(page).evaluate((field: HTMLTextAreaElement) => field.selectionStart);
	// 참고 목록과 요청 칸은 저마다의 알림이 끊긴 것을 보인다.
	const warnings = page.getByRole('alert').filter({ hasText: /알림/ });
	await expect(warnings).toContainText(['변경 알림이 끊겼습니다', '요청 알림에 다시 연결']);
	const url = hub.url + '/api/library/items/' + asset;
	const tag = (await page.request.get(url)).headers().etag;
	const saved = await page.request.put(url, {
		headers: { Origin: hub.url, 'If-Match': tag }, data: { favorite: true, marks: { note: '다른 탭의 변경' } }
	});
	expect(saved.status()).toBe(204);
	await expect.poll(() => failed).toBeGreaterThan(1);
	offline = false;
	await expect(warnings).toHaveCount(0, { timeout: 35_000 });
	await expect(judgment(page).getByRole('alert')).toContainText('다른 탭의 변경', { timeout: 15_000 });
	await expect(tile(page, asset)).toContainText('즐겨찾기');
	await expect(memo(page)).toBeFocused();
	await expect(memo(page)).toHaveValue('끊긴 동안 쓴 글');
	expect(await memo(page).evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(cursor);
	expect(writes).toBe(0);
});

test('422가 가리키는 파일과 칸과 규칙을 보고 고친 뒤 같은 화면에서 다시 읽는다', async ({ page, library }) => {
	const root = await library.repo.addWorktree('broken', 'broken');
	const file = join(root, 'library/items/' + SITE + '.json');
	const original = await readFile(file, 'utf8');
	await writeFile(file, original.replace('"title"', '"titel"'));
	const hub = await library.start();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(hub.url + '/w/broken/library');
	const alert = page.getByRole('alert').filter({ hasText: '참고 자료' });
	await expect(alert).toContainText('library/items/' + SITE + '.json#/title');
	await expect(alert).toContainText('missing-field');
	await expect(alert).toContainText('필수 칸이 빠졌다.');
	await expect(alert).toContainText('unknown-field');
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await writeFile(file, original);
	await button(alert, '다시 불러오기').press('Enter');
	await expect(tile(page, SITE)).toBeVisible({ timeout: 20_000 });
	await expect(alert).toHaveCount(0);
});

for (const how of ['되돌리고 다시 읽으면', '밖에서 커밋하면 저절로']) {
	test(`외부 변경으로 저장이 막혀도 그 변경을 ${how} 쓰던 초안을 저장할 수 있다`, async ({ page, library }) => {
		const { repo } = library;
		const file = join(repo.root, 'library/items/' + SITE + '.json');
		const original = await readFile(file, 'utf8');
		const read = readsOf(page, '/api/library');
		const hub = await library.start();
		await page.goto(hub.url + address);
		await memo(page).fill('막힌 동안의 초안');
		await onNextWrite(page, () => writeFile(file, original.replace('"title"', '"title" ')));
		await button(judgment(page), '판정 저장').press('Enter');
		const alert = judgment(page).getByRole('alert');
		await expect(alert).toContainText('외부 변경', { timeout: 20_000 });
		await expect(memo(page)).toBeDisabled();
		await expect(button(judgment(page), '다시 시도')).toHaveCount(0);
		const reread = button(judgment(page), '다시 읽기');
		await expect(reread).toBeEnabled();
		if (how.startsWith('되돌리고')) {
			await writeFile(file, original);
			await reread.press('Enter');
		} else {
			// 커밋과 겹친 조회는 실패할 수 있다. 한 번 실패해도 잠금이 풀렸는지 계속 본다.
			await page.route('**/api/library', (route) => route.fulfill({ status: 503, json: { message: '현재 상태를 확인할 수 없습니다.' } }), { times: 1 });
			await read();
			await repo.git('commit', '-qam', '밖에서 커밋');
			// 목록은 남고 위에 한 줄로 알린다. 서버가 준 글은 「자세히」에 접혀 있다
			const failure = page.locator('[data-slot="load-failure"]');
			await expect(failure).toBeVisible({ timeout: 20_000 });
			await expect(failure).toContainText('현재 상태를 확인할 수 없습니다.');
		}
		await expect(memo(page)).toBeEnabled({ timeout: 20_000 });
		await expect(memo(page)).toHaveValue('막힌 동안의 초안');
		await button(judgment(page), '다시 시도').press('Enter');
		// 라이브 저장은 후보를 빌드하고 모든 장면을 그려 본 뒤에 끝난다.
		await expect(judgment(page).getByRole('status')).toHaveText('저장됨', { timeout: 60_000 });
		const saved = JSON.parse(await repo.git('show', 'HEAD:library/items/' + asset + '.json'));
		expect(saved.marks.note).toBe('막힌 동안의 초안');
	});
}

test('반영으로 사라진 항목과 진술의 초안을 복사하고 버릴 수 있으며 파일을 다시 쓰지 않는다', async ({ page, library }) => {
	const { repo } = library;
	const proposed = await repo.addWorktree('remove', 'remove');
	const path = join(proposed, 'library/sets/reading-patterns.json');
	const group = JSON.parse(await readFile(path, 'utf8'));
	group.members = group.members.filter((member: { item: string }) => member.item !== asset);
	await writeFile(path, JSON.stringify(group));
	// 테마가 출처로 인용한 항목은 지울 수 없으므로 인용도 같은 실험에서 뺀다.
	const themePath = join(proposed, 'themes/night-field/theme.json');
	const theme = JSON.parse(await readFile(themePath, 'utf8'));
	theme.sources = theme.sources.filter((source: { item: string }) => source.item !== asset);
	await writeFile(themePath, JSON.stringify(theme));
	await unlink(join(proposed, 'library/items/' + asset + '.json'));
	await unlink(join(proposed, 'library/statements/image.json'));
	await gitIn(proposed)('commit', '-qam', '항목과 진술 정리');
	const hub = await library.start();
	const copies = await clipboard(page);
	const writes: string[] = [];
	page.on('request', (request) => { if (request.method() === 'PUT') writes.push(request.url()); });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(hub.url + address + '&tag=' + encodeURIComponent('이미지'));
	const guess = page.getByRole('article', { name: /차트에서 먼저/ });
	await expect(button(guess, '고쳐 쓰기')).toBeEnabled();
	await button(guess, '고쳐 쓰기').press('Enter');
	await guess.getByRole('textbox').fill('남길 취향 문장');
	await memo(page).fill('지우기 전의 메모');
	await memo(page).scrollIntoViewIfNeeded();
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'land', 'remove'], dirname(repo.root));
	expect(result.code, result.output).toBe(0);
	await expect(tile(page, asset)).toHaveCount(0);
	const item = page.getByRole('region', { name: /규칙 90의 반복무늬/ });
	const statement = page.getByRole('region', { name: /차트에서 먼저/ });
	await expect(item).toContainText('지우기 전의 메모');
	await expect(item).toBeFocused();
	await expect(item).toBeInViewport();
	await expect(statement).toContainText('남길 취향 문장');
	await expect.poll(() => new URL(page.url()).searchParams.has('item')).toBe(false);
	expect(new URL(page.url()).searchParams.get('tag')).toBe('이미지');
	for (const region of [item, statement]) {
		await button(region, '초안 복사').press('Enter');
		await button(region, '초안 버리기').press('Enter');
		await expect(region).toHaveCount(0);
	}
	expect(copies).toEqual(['지우기 전의 메모', '남길 취향 문장']);
	expect(writes).toEqual([]);
	expect(await repo.git('status', '--porcelain')).toBe('');
});

test('같은 화면 안에서는 묻지 않고 다른 화면으로 이동할 때 초안을 남길 수 있다', async ({ page, library }) => {
	const hub = await library.start();
	const messages: string[] = [];
	page.on('dialog', async (dialog) => {
		messages.push(dialog.message());
		if (messages.length === 1) await dialog.dismiss();
		else await dialog.accept();
	});
	await page.goto(hub.url + address);
	await memo(page).fill('떠나기 전의 메모');
	await button(page, '크게 보기 닫기').press('Enter');
	await tile(page, SITE).press('Enter');
	expect(messages).toEqual([]);
	const link = page.getByRole('link', { name: '덱', exact: true }).first();
	await link.press('Enter');
	await expect.poll(() => messages).toHaveLength(1);
	expect(messages[0]).toContain('저장하지 않은');
	await tile(page, asset).press('Enter');
	await expect(memo(page)).toHaveValue('떠나기 전의 메모');
	await link.press('Enter');
	await expect(page).toHaveURL(hub.url + '/decks');
	expect(messages).toHaveLength(2);
});
