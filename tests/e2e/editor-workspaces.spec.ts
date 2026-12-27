/** 제품 빌드와 전용 Git에서 화면의 실험 관리·편집 인계·충돌·보관을 끝까지 실행한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { axe, hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { DECK, DECK_FILE, ORIGINAL_TITLE, deck, test } from '../helpers/working-copy-e2e.ts';

const wait = { timeout: 30_000 };
// 저장 하나는 후보를 빌드해 모든 장면을 그려 본 뒤에 끝난다. 부하가 있으면 30초 가까이 걸린다.
const SAVED = { timeout: 90_000 };
const button = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true });
const menu = (page: Page) => page.getByTestId('workspace-menu');
const entry = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });

async function open(page: Page, name: string) {
	await menu(page).click();
	await entry(page, name).click();
	await expect(page.getByRole('dialog', { name, exact: true })).toBeVisible();
}

async function check(page: Page, title: string) {
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();
	expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
	const violations = await axe(page);
	const serious = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
	await test.info().attach(title, { body: JSON.stringify(violations), contentType: 'application/json' });
	expect(serious.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
}

/** 편집기에서 쓰는 HTTP 저장 경계다. 각 탭에서 같은 출처로 읽은 원문 태그만 보낸다. */
async function edit(page: Page, name: string | null, title: string, slideOnly = false) {
	const route = '/api/' + (name ? 'w/' + name + '/' : '') + 'decks/' + DECK;
	return page.evaluate(async ({ route, body }) => {
		const before = await fetch(route);
		const tag = before.headers.get('etag');
		if (!tag) return before.status;
		const response = await fetch(route, { method: 'PUT', body, headers: { 'if-match': tag, 'content-type': 'application/json' } });
		return response.status;
	}, { route, body: slideOnly ? deck(title).replace(JSON.stringify(title), JSON.stringify(ORIGINAL_TITLE)) : deck(title) });
}

async function baked(url: string, previous?: string) {
	let input = '';
	await expect.poll(async () => {
		const response = await fetch(url + '/decks.json');
		const list: LiveListJson = await response.json();
		const bake = list.decks.find(({ id }) => id === DECK)?.bake;
		if (bake?.state !== 'ready' || !bake.input || bake.input === previous) return false;
		input = bake.input;
		return true;
	}, { timeout: 60_000 }).toBe(true);
	return input;
}

async function thumbnail(url: string) {
	const response = await fetch(url + '/decks/' + DECK + '/thumbnails/0');
	expect(response.ok).toBe(true);
	expect(response.headers.get('content-type')).toContain('image/png');
	return Buffer.from(await response.arrayBuffer());
}

/** 실제 저장 요청만 잠시 붙들어, 파일에는 아직 없는 탭의 편집도 인계 전에 확인한다. */
async function editInTab(work: Page) {
	await work.getByTestId('deck-edit').click();
	const title = work.getByRole('textbox', { name: '제목', exact: true });
	await expect(title).toBeEditable(wait);
	const save = work.locator('[data-save-status]');
	const url = '**/api/w/paper/decks/' + DECK;
	const gate = Promise.withResolvers<void>();
	await work.route(url, async (route) => {
		if (route.request().method() === 'PUT') await gate.promise;
		await route.continue();
	});
	try {
		const request = work.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/decks/' + DECK));
		await title.fill('실험의 새 제목');
		await title.press('Enter');
		await request;
		await open(work, '실험 관리');
		await expect(work.getByRole('alert')).toContainText('저장 완료를 확인할 수 없습니다');
		for (const name of ['파일로 편집하기', '라이브 변경 가져오기', '버리기']) {
			await expect(button(work, name)).toBeDisabled(wait);
		}
		// 아직 저장한 것이 없다. 만들 때 넣은 설정만으로는 합칠 것이 생기지 않는다
		await expect(button(work, '라이브에 합치기')).toHaveCount(0);
		await button(work, '닫기').click();
	} finally {
		gate.resolve();
	}
	await expect(save).toHaveText('저장됨', SAVED);
	await work.unroute(url);
	await work.getByRole('button', { name: '슬라이드 추가', exact: true }).click();
	await work.locator('[data-scene-id="full-image"]').click();
	const input = join(HUB, 'tests/fixtures/media/dot.png');
	const file = await readFile(input);
	const hash = sha256(file);
	const chooser = work.waitForEvent('filechooser');
	await work.getByRole('button', { name: /파일 선택/ }).click();
	const saving = work.waitForResponse((response) => response.request().method() === 'PUT' &&
		response.url().endsWith('/decks/' + DECK) && response.request().postData()?.includes(hash) === true, SAVED);
	await (await chooser).setFiles(input);
	const saved = await saving;
	expect(saved.status()).toBe(204);
	await expect(save).toHaveText('저장됨', wait);
	return { file, hash };
}

test('실험의 덱도 같은 창에서 HTML 이 먼저 골라져 있고, 만드는 동안 기다렸다가 노트를 뺀 HTML 과 ZIP 을 받는다', async ({ page, site }) => {
	test.setTimeout(150_000);
	await site.start(120_000);
	const { root } = await site.take('export-test');
	const words = '발표 때만 볼 말';
	await writeFile(join(root, DECK_FILE), deck(ORIGINAL_TITLE).replace('"beats"', `"notes":"${words}","beats"`));
	await page.goto(site.url + '/w/export-test/decks');
	await hydrated(page);
	const dialog = page.getByRole('dialog', { name: '내보내기' });
	const show = async () => (await deckMenuItem(page, ORIGINAL_TITLE, '내보내기…')).click();
	const get = async (name: string) => {
		const coming = page.waitForEvent('download', SAVED);
		await button(page, '받기').click();
		await expect(dialog).toContainText('파일을 만드는 중입니다.');
		const download = await coming;
		expect(download.suggestedFilename()).toBe(name);
		await expect(dialog).toHaveCount(0);
		return readFile(await download.path());
	};
	await show();
	await expect(dialog.getByTestId('export-name')).toHaveText(DECK + '.html');
	await expect(dialog.getByRole('checkbox', { name: '다른 형식으로 받기' })).not.toBeChecked();
	await expect(dialog.getByRole('button', { name: '이름 바꾸기' })).toHaveCount(0);
	expect((await get(DECK + '.html')).includes(words)).toBe(true);
	await show();
	await dialog.getByRole('checkbox', { name: '발표자 노트 포함' }).uncheck();
	const quiet = await get(DECK + '.html');
	expect([quiet.includes(words), quiet.includes(ORIGINAL_TITLE)]).toEqual([false, true]);
	await show();
	await dialog.getByRole('checkbox', { name: '다른 형식으로 받기' }).check();
	await dialog.getByRole('radio', { name: 'ZIP' }).check();
	expect((await get(DECK + '.zip')).subarray(0, 2).toString()).toBe('PK');
});

test('키보드로 새 실험을 만들면 그 탭에서 실험이 열리고, 거기서 편집한 뒤 권한 변경과 합치기를 확인한다', async ({ page: work, site }) => {
	test.setTimeout(240_000);
	await site.start(120_000, { bake: true });
	const original = await baked(site.url);
	const before = await thumbnail(site.url);
	await work.goto(site.url + '/decks');
	await hydrated(work);
	await menu(work).focus();
	await work.keyboard.press('Enter');
	await expect(entry(work, '새 실험')).toBeVisible();
	await work.keyboard.press('End');
	await work.keyboard.press('ArrowUp');
	await expect(entry(work, '새 실험')).toBeFocused();
	await work.keyboard.press('Enter');
	const field = work.getByRole('textbox', { name: '실험 이름' });
	await expect(field).toBeFocused(wait);
	await field.fill('main');
	await expect(button(work, '실험 만들기')).toBeDisabled();
	await field.fill('paper');
	await work.getByRole('textbox', { name: '표시 이름 (선택)' }).fill('발표 연습');
	await check(work, '새 실험');
	await field.press('Enter');
	await expect(work).toHaveURL(site.url + '/w/paper/decks', wait);
	await expect(work.getByRole('dialog')).toHaveCount(0);
	await expect(menu(work)).toHaveText(/실험 ·\s*발표 연습 \(paper\)/);
	const main = await site.head();
	const { file, hash } = await editInTab(work);
	const root = join(site.root + '.workspaces', 'paper');
	const meta = await readFile(join(root, metaPath(hash)));
	expect(await readFile(join(root, DECK_FILE), 'utf8')).toContain('media:' + hash);
	expect(await readFile(objectAt(deviceMedia(site.root), hash))).toEqual(file);
	await expect(readFile(join(site.root, metaPath(hash)))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await site.head()).toBe(main);
	expect(await readFile(join(site.root, DECK_FILE), 'utf8')).toContain(ORIGINAL_TITLE);
	expect((await thumbnail(site.url)).equals(before)).toBe(true);
	expect(await baked(site.url)).toBe(original);
	await open(work, '실험 관리');
	await button(work, '파일로 편집하기').click();
	await button(work, '파일로 편집하기 확인').click();
	await expect(button(work, '허브에서 편집하기')).toBeVisible(wait);
	await expect(work.locator('[data-inspector] input[type=file]')).toBeDisabled(wait);
	expect(await edit(work, 'paper', '늦게 온 제목')).toBe(403);
	await button(work, '허브에서 편집하기').click();
	await button(work, '허브에서 편집하기 확인').click();
	await expect(button(work, '라이브에 합치기')).toBeVisible(wait);
	await expect(work.locator('[data-inspector] input[type=file]')).toBeEnabled(wait);
	await check(work, '실험 관리');
	await button(work, '라이브에 합치기').click();
	await button(work, '라이브에 합치기 확인').click();
	await expect(work.getByText('라이브에 반영했습니다.')).toBeVisible({ timeout: 90_000 });
	await expect(work.getByText('슬라이드 1장의 앞 모습을 버전으로 남겼습니다.')).toBeVisible();
	expect(await readFile(join(site.root, DECK_FILE), 'utf8')).toContain('실험의 새 제목');
	expect(await readFile(join(site.root, DECK_FILE), 'utf8')).toContain('media:' + hash);
	expect(await readFile(join(site.root, metaPath(hash)))).toEqual(meta);
	const published = await baked(site.url, original);
	const after = await thumbnail(site.url);
	expect(after.equals(before)).toBe(false);
	await test.info().attach('자동 굽기', { body: JSON.stringify({ original, published }), contentType: 'application/json' });
	await test.info().attach('반영 전', { body: before, contentType: 'image/png' });
	await test.info().attach('반영 후', { body: after, contentType: 'image/png' });
});

test('같은 덱의 충돌을 중단하고 재시작 뒤 다시 열어 항목별로 해결한다', async ({ page, site }) => {
	test.setTimeout(180_000);
	await site.start(120_000);
	const work = await site.take('paper');
	await page.goto(work.url);
	await hydrated(page);
	await open(page, '실험 관리');
	await button(page, '허브에서 편집하기').click();
	await button(page, '허브에서 편집하기 확인').click();
	await expect(button(page, '라이브 변경 가져오기')).toBeVisible(wait);
	expect(await edit(page, 'paper', '실험의 선택', true)).toBe(204);
	const ours = await site.head(work.root);
	expect(await edit(page, null, '라이브의 선택', true)).toBe(204);
	const theirs = await site.head();
	await button(page, '라이브 변경 가져오기').click();
	await expect(page.getByRole('alert')).toContainText('바뀌었습니다', wait);
	await button(page, '상태 다시 확인').click();
	await button(page, '라이브 변경 가져오기').click();
	await expect(page.getByText('남은 충돌 1개')).toBeVisible(wait);
	await expect(button(page, '라이브에 합치기')).toHaveCount(0);
	const edited = (await readFile(join(work.root, DECK_FILE), 'utf8')) + '\n직접 고친 내용';
	await writeFile(join(work.root, DECK_FILE), edited);
	await button(page, '상태 다시 확인').click();
	await button(page, '가져오기 중단').click();
	await button(page, '가져오기 중단 확인').click();
	const kept = page.getByText(/충돌 파일에서 고친 내용 1개는 커밋 [0-9a-f]{9}에 보관했습니다/);
	await expect(kept).toBeVisible(wait);
	await expect(button(page, '라이브 변경 가져오기')).toBeVisible(wait);
	const commit = /커밋 ([0-9a-f]{9})/.exec(await kept.innerText())?.[1];
	expect(await site.observe(work.root, 'show', commit + ':catchup-abort/' + DECK_FILE)).toBe(edited);
	await site.cleanAt(work.root, ours);
	await button(page, '라이브 변경 가져오기').click();
	await expect(page.getByText('남은 충돌 1개')).toBeVisible(wait);
	await page.goto('about:blank');
	await site.start(120_000);
	await page.goto(site.url + '/decks');
	await hydrated(page);
	await open(page, '실험 관리');
	await button(page, 'paper').click();
	await expect(page.getByText('남은 충돌 1개')).toBeVisible(wait);
	await check(page, '남은 충돌');
	await expect(button(page, '덱 ' + DECK + ' 실험 사용')).toBeEnabled();
	await expect(button(page, '장별 선택 적용')).toBeDisabled();
	await page.getByRole('combobox', { name: '1번 슬라이드' }).selectOption('ours', { timeout: 8_000 });
	await button(page, '장별 선택 적용').click();
	await button(page, '해결 내용 저장').click({ timeout: 30_000 });
	await expect(button(page, '라이브에 합치기')).toBeVisible(wait);
	expect((await site.observe(work.root, 'log', '-1', '--format=%P')).trim()).toBe(ours + ' ' + theirs);
	expect(await site.head()).toBe(theirs);
	expect(await readFile(join(work.root, DECK_FILE), 'utf8')).toContain('실험의 선택');
});

test('실험 창의 제목과 닫는 단추는 상태를 읽은 뒤에도 제자리에 있다', async ({ page, site }) => {
	test.setTimeout(150_000);
	await site.start(120_000);
	const work = await site.take('paper');
	let held = Promise.withResolvers<void>();
	await page.route((url) => url.pathname === '/api/experiments', async (route) => { await held.promise; await route.continue(); });
	for (const [width, height] of [[1440, 900], [390, 844]]) {
		await page.setViewportSize({ width, height });
		held = Promise.withResolvers();
		await page.goto(work.url);
		await (width === 390 ? hydratedNarrow(page) : hydrated(page));
		await open(page, '실험 관리');
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('status')).toHaveText('상태를 확인하고 있습니다.');
		await dialog.evaluate((box) => Promise.all(box.getAnimations().map((motion) => motion.finished)));
		const boxes = async () => [await dialog.getByRole('heading', { level: 2 }).boundingBox(), await button(page, '닫기').boundingBox()];
		const before = await boxes();
		held.resolve();
		await expect(button(page, '허브에서 편집하기')).toBeVisible(wait);
		expect(await boxes()).toEqual(before);
		await button(page, '닫기').click();
		await expect(dialog).toHaveCount(0);
	}
});

test.describe('좁은 화면에서 보관과 복원', () => {
	test.use({ hasTouch: true, colorScheme: 'dark', viewport: { width: 390, height: 844 } });

	test('반영하지 않은 커밋을 확인하고 터치로 버린 실험을 되살린다', async ({ page, site }) => {
		test.setTimeout(150_000);
		await site.start(120_000);
		const work = await site.take('paper');
		await page.goto(work.url);
		await hydratedNarrow(page);
		await menu(page).tap();
		await entry(page, '실험 관리').tap();
		await button(page, '허브에서 편집하기').tap();
		await button(page, '허브에서 편집하기 확인').tap();
		await expect(button(page, '버리기')).toBeVisible(wait);
		await button(page, '닫기').tap();
		expect(await edit(page, 'paper', '복원할 제목')).toBe(204);
		await menu(page).tap();
		await entry(page, '실험 관리').tap();
		await button(page, '버리기').tap();
		await expect(page.getByText('라이브에 없는 저장 1개와 저장하지 않은 파일 변경 0개를 보관하고')).toBeVisible(wait);
		await check(page, '버리기');
		await button(page, '보관하고 버리기').tap();
		await expect(button(page, '라이브로 돌아가기')).toBeVisible(wait);
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(site.url + '/decks', wait);
		await menu(page).tap();
		await expect(page.getByTestId('workspace-menu-item')).toHaveCount(0);
		await entry(page, '버린 실험 복원').tap();
		await expect(button(page, 'paper 복원')).toBeVisible(wait);
		await check(page, '복원');
		await button(page, 'paper 복원').tap();
		await expect(page).toHaveURL(site.url + '/w/paper/decks', wait);
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(await readFile(join(work.root, DECK_FILE), 'utf8')).toContain('복원할 제목');
	});
});
