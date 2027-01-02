import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { formatDeck } from '../../src/slices/deck-editing/format.wire.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { button, experiment, test } from '../helpers/library-e2e.ts';
import { PAPER, readyStage, review, unfoldReview, WAIT } from '../helpers/theme-e2e.ts';

test('실험에서 후보를 써 보고 취소한 뒤 라이브 한 덱에만 적용하고, 노트를 남겨 테마만 되돌린다', async ({ page, library }) => {
	test.setTimeout(300_000);
	const { root, git } = library.repo;
	const path = 'decks/pages/deck.json';
	const read = async (where = root) => JSON.parse(await readFile(join(where, path), 'utf8'));
	const original = await read();
	original.language = 'ko';
	original.type = { scale: 1.1 };
	original.segments = original.segments.slice(0, 1);
	original.segments[0].adjust = [{ at: '/title', text: original.segments[0].props.title, weight: 700 }];
	await writeFile(join(root, path), formatDeck(original));
	await git('commit', '-qam', '글자 설정이 있는 덱');
	const hub = await library.start(root, undefined, true);
	const api = hub.url + '/api/decks/pages';
	const etag = (await page.request.get(api)).headers().etag;
	await expect.poll(async () => (await page.request.post(hub.url + '/api/finals', {
		headers: { origin: hub.url }, data: { deck: 'pages', etag, name: '발표 보관본' }
	})).status(), { timeout: 120_000, intervals: [1000] }).toBe(201);
	const finals = await git('ls-tree', '-r', 'HEAD', 'finals');
	expect(finals).toContain('deck.html');
	const other = await git('show', 'HEAD:decks/demo/deck.json');
	expect(JSON.parse(other).theme).toBe(original.theme);

	const trial = await experiment(hub, library.repo, 'paper');
	await page.goto(trial.url + '/themes?deck=pages&view=detail&theme=' + PAPER);
	await button(page, '초안 편집').click({ timeout: WAIT });
	await readyStage(page, PAPER, 0);
	await page.getByLabel('왼쪽 여백', { exact: true }).fill('84');
	await page.getByLabel('후보 ID', { exact: true }).fill('paper-wide');
	await page.getByLabel('후보 이름', { exact: true }).fill('넓은 여백');
	await button(page, '새 후보로 저장').click();
	await button(page, '후보 열기').click({ timeout: 100_000 });
	await readyStage(page, 'paper-wide', 0);
	const area = page.locator('[data-target-summary="deck"]');
	const apply = area.locator('[data-use="paper-wide"]');
	const undo = button(area, '테마만 되돌리기');
	await expect(area).toContainText('아직 라이브에 없습니다');
	await expect(area).toContainText('요소별 글자 설정');
	await apply.click();
	await expect(undo).toBeVisible({ timeout: WAIT });
	expect(await read(trial.root)).toEqual({ ...original, theme: 'paper-wide' });
	expect(await read()).toEqual(original);
	const dialog = page.getByRole('dialog');
	await button(area, '실험 반영 검토').click();
	await button(dialog, '라이브에 합치기').click({ timeout: WAIT });
	await expect(dialog).toContainText(path);
	await expect(dialog).toContainText('themes/paper-wide/theme.css');
	await button(dialog, '취소').click();
	await page.keyboard.press('Escape');
	await expect.soft(button(area, '실험 반영 검토')).toBeFocused();
	await undo.click();
	await expect(area).toContainText('되돌렸습니다', { timeout: WAIT });
	expect(await read(trial.root)).toEqual(original);

	// 채택한 뒤에도 실험에만 있는 테마를 라이브로 가져올 수 있다.
	const form = review(page, 'paper-wide');
	await unfoldReview(page, 'paper-wide');
	await form.getByRole('combobox', { name: '상태' }).selectOption('adopted');
	await button(form, '저장').click();
	await expect(form).toContainText('저장됨', { timeout: WAIT });
	await expect(area).toContainText('아직 라이브에 없습니다');
	await button(area, '실험 반영 검토').click();
	await button(dialog, '라이브에 합치기').click({ timeout: WAIT });
	await expect(dialog).toContainText('themes/paper-wide/theme.css');
	await expect(dialog).not.toContainText(path);
	await button(dialog, '취소').click();
	expect(await read()).toEqual(original);
	await button(dialog, '라이브에 합치기').click();
	await button(dialog, '라이브에 합치기 확인').click();
	await expect(dialog).toContainText('라이브에 반영했습니다.', { timeout: WAIT });
	await page.keyboard.press('Escape');
	const live = area.getByRole('link', { name: '라이브에서 확인' });
	await expect.soft(live).toBeFocused({ timeout: WAIT });
	await live.click();
	await expect(page).toHaveURL(/\/themes\?.*candidate=/);
	await expect(area).toContainText('라이브에 반영된 후보');
	await readyStage(page, 'paper-wide', 0);
	const landed = await git('rev-parse', 'HEAD');
	let fail = true;
	await page.route(api, (route) => {
		if (route.request().method() !== 'PUT' || !fail) return route.continue();
		fail = false;
		return route.fulfill({ status: 409, json: { message: '저장이 잠겼습니다.' } });
	});
	await apply.click();
	await expect(area).toContainText('후보는 라이브에 반영됐습니다.', { timeout: WAIT });
	expect(await read()).toEqual(original);
	await button(area, '다시 시도').click();
	await expect(undo).toBeVisible({ timeout: WAIT });
	expect(await git('rev-parse', 'HEAD^')).toBe(landed);
	expect(await read()).toEqual({ ...original, theme: 'paper-wide' });

	await area.getByRole('link', { name: '덱 편집 열기' }).click();
	await page.getByRole('radio', { name: '노트', exact: true }).click({ timeout: WAIT });
	const notes = '테마를 바꾼 뒤 적은 노트';
	const field = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await field.fill(notes);
	await field.press('Tab');
	await expect.poll(async () => (await read()).segments[0].notes, { timeout: WAIT }).toBe(notes);
	await page.goBack();
	await expect(undo).toBeVisible({ timeout: WAIT });
	await page.reload();
	await expect(undo).toBeVisible({ timeout: WAIT });
	await undo.click();
	await expect(area).toContainText('되돌렸습니다', { timeout: WAIT });
	expect(await read()).toEqual({ ...original, segments: [{ ...original.segments[0], notes }] });
	expect(await git('show', 'HEAD:decks/demo/deck.json')).toBe(other);
	expect(await git('ls-tree', '-r', 'HEAD', 'finals')).toBe(finals);
	expect(await git('status', '--porcelain')).toBe('');

	// 라이브에서 평가를 저장해 판이 달라졌을 때 같은 테마를 다시 고른다.
	await unfoldReview(page, 'paper-wide');
	await form.getByRole('textbox', { name: '메모' }).fill('제목 왼쪽에 여백이 충분합니다.');
	await button(form, '저장').click();
	await expect(form).toContainText('저장됨', { timeout: WAIT });
	await expect(apply).toBeDisabled();
	await button(area, '지금 판 선택').click();
	await expect(page).not.toHaveURL(/candidate=/);
	await expect(apply).toBeEnabled({ timeout: WAIT });
	await expect(page.locator('body')).not.toBeFocused();
});

test('저장하는 동안 다른 실험으로 옮겨도 되돌리기는 적용한 실험에만 남는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const hub = await library.start();
	const [first, second] = [await experiment(hub, library.repo, 'aa'), await experiment(hub, library.repo, 'bb')];
	const path = 'decks/pages/deck.json';
	const text = JSON.parse(await readFile(join(second.root, path), 'utf8'));
	// 옮겨 간 실험의 같은 덱이 이미 그 테마를 쓰면, 잘못 붙은 기록이 바로 드러난다.
	await writeFile(join(second.root, path), formatDeck({ ...text, theme: PAPER }));
	await gitIn(second.root)('commit', '-qam', '같은 테마를 쓰는 덱');
	const gate = Promise.withResolvers<void>();
	const sent = Promise.withResolvers<void>();
	await page.route(hub.url + '/api/w/aa/decks/pages', async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		sent.resolve();
		await gate.promise;
		await route.continue();
	});
	await page.goto(first.url + '/themes?deck=pages&view=detail&theme=' + PAPER);
	const area = page.locator('[data-target-summary="deck"]');
	const undo = button(area, '테마만 되돌리기');
	const using = page.locator(`[data-using="${PAPER}"]`);
	// 상세 보기에서는 적용 단추가 대상 안내 밖, 테마 이름 옆에 있다.
	await page.locator(`[data-use="${PAPER}"]`).click({ timeout: WAIT });
	await sent.promise;
	// 주소를 새로 여는 대신 화면 안에서 옮겨야 저장을 기다리던 화면이 살아 있다.
	await page.evaluate((to) => {
		const link = Object.assign(document.createElement('a'), { href: to });
		document.body.append(link);
		link.click();
		link.remove();
	}, '/w/bb/themes?deck=pages&view=detail&theme=' + PAPER);
	await expect(using).toBeVisible({ timeout: WAIT });
	await expect(area).toContainText('‘bb’ 실험');
	const saved = page.waitForResponse((response) => response.url() === hub.url + '/api/w/aa/decks/pages' && response.request().method() === 'PUT');
	gate.resolve();
	expect((await saved).status()).toBe(204);
	await expect(page.locator('[data-sonner-toast]')).toContainText('테마를 적용했습니다', { timeout: WAIT });
	expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('ph-theme-undo') ?? 'null'))).toMatchObject({ workspace: 'aa', deck: 'pages', to: PAPER });
	await page.reload();
	await expect(using).toBeVisible({ timeout: WAIT });
	await expect(undo).toHaveCount(0);
	await page.goto(first.url + '/themes?deck=pages&view=detail&theme=' + PAPER);
	await undo.click({ timeout: WAIT });
	await expect(area).toContainText('되돌렸습니다', { timeout: WAIT });
	expect(JSON.parse(await readFile(join(first.root, path), 'utf8')).theme).toBe(text.theme);
	expect(JSON.parse(await readFile(join(second.root, path), 'utf8')).theme).toBe(PAPER);
});
