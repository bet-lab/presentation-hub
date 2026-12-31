/** 덱의 언어와 테마의 지원 언어. 새 덱, 테마 적용, 덱 설정, 슬라이드 모으기가 같은 규칙을 쓰고, 발표 문서와 오프라인 파일이 덱의 언어와 테마의 글꼴을 갖는지 본다. */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { HUB } from '../helpers/build.ts';
import type { ContentRepo } from '../helpers/content-repo.ts';
import { putDeck } from '../helpers/decks.ts';
import { button, test } from '../helpers/library-e2e.ts';
import { deck as deckChoice, NIGHT, PAPER, row, WAIT } from '../helpers/theme-e2e.ts';

const SAVED = { timeout: 90_000 };
const REFUSED = '‘종이 색인’ 테마는 한국어만 지원해 영어 덱에 적용할 수 없습니다.';
const USABLE = '쓸 수 있는 테마: ';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(240_000);

const slide = (id: string, title: string) =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
const deckText = (id: string, over: object, segments: unknown[]) =>
	JSON.stringify({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', ...over, segments }, null, 2) + '\n';

const DECKS = {
	english: deckText('english', { language: 'en' }, [slide('a', 'Cooling load in 24 buildings'), slide('b', 'What changed')]),
	korean: deckText('korean', { language: 'ko' }, [slide('a', '건물 24동의 냉방 부하')]),
	mixed: deckText('mixed', { language: 'mixed', theme: NIGHT }, [slide('a', '냉방 부하 Cooling load 24')]),
	unset: deckText('unset', {}, [slide('a', '언어를 정하지 않은 덱')]),
	// 테마가 같고 언어만 다른 두 덱
	kept: deckText('kept', { language: 'en', theme: PAPER }, [slide('a', 'Kept in English')]),
	paper: deckText('paper', { language: 'ko', theme: PAPER }, [slide('a', '종이 색인으로 만든 덱')])
};
const WARNED = '‘종이 색인’ 테마는 한국어만 지원합니다. 영어 글자가 다른 글꼴로 보일 수 있습니다.';

/** 종이 색인은 한국어만 지원하는 것으로 두고, 언어가 다른 덱들을 커밋한다. */
async function prepare(repo: ContentRepo) {
	const file = join(repo.root, 'themes', PAPER, 'theme.json');
	await writeFile(file, (await readFile(file, 'utf8')).replace('\t\t"ko",\n\t\t"en"\n', '\t\t"ko"\n'));
	for (const [id, text] of Object.entries(DECKS)) await putDeck(repo.root, id, text);
	await repo.git('add', '--all');
	await repo.git('commit', '--quiet', '-m', '언어가 다른 덱');
}
const fileOf = (repo: ContentRepo, id: string) => readFile(join(repo.root, 'decks', id, 'deck.json'), 'utf8');

test('영어 덱에는 한국어 테마를 적용할 수 없고 까닭과 쓸 수 있는 테마를 보인다. 목록은 지원 언어와 상태로 거른다', async ({ page, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	await page.goto(hub.url + '/themes?deck=english&theme=' + PAPER);
	await expect(deckChoice(page)).toHaveValue('english', { timeout: WAIT });
	const target = page.locator('[data-target-summary="deck"]');
	await expect(target.locator('[data-target-language]')).toContainText('영어');
	await expect(page.getByText(REFUSED).first()).toBeVisible({ timeout: WAIT });
	await expect(page.getByText(USABLE).first()).toContainText('밤의 시야');
	const use = page.locator(`[data-use="${PAPER}"]`).first();
	if (await use.count()) await expect(use).toBeDisabled();
	await expect(row(page, 'default').locator('[data-theme-facts]')).toContainText('쓰는 덱');

	const filter = page.getByRole('group', { name: '테마 거르기' });
	await filter.getByLabel('지원 언어로 거르기').selectOption('en');
	await expect(row(page, PAPER)).toHaveCount(0);
	await expect(row(page, NIGHT)).toBeVisible();
	await filter.getByLabel('상태로 거르기').selectOption('retired');
	await expect(filter).toContainText('조건에 맞는 테마가 없습니다.');
	await expect(page).toHaveURL(/language=en/);

	// 이미 맞지 않는 테마를 쓰는 덱에도 그 사실을 적는다
	await page.goto(hub.url + '/themes?deck=kept');
	await expect(row(page, PAPER).locator('[data-using]')).toBeVisible({ timeout: WAIT });
	await expect(row(page, PAPER).locator('[data-language-warning]')).toHaveText(WARNED);
});

test('「이 덱에 쓰기」를 누른 뒤 다른 탭이 덱의 언어를 바꿨으면 최신 언어로 다시 확인하고 적용하지 않는다', async ({ page, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	const url = hub.url + '/api/decks/korean';
	let puts = 0;
	await page.route(url, async (route) => {
		if (route.request().method() === 'PUT' && !puts++) {
			const read = await page.request.get(url);
			const saved = await page.request.put(url, {
				headers: { 'Content-Type': 'application/json', 'If-Match': read.headers().etag, Origin: hub.url },
				data: JSON.stringify({ ...await read.json(), language: 'en' })
			});
			expect(saved.status()).toBe(204);
		}
		await route.continue();
	});
	await page.goto(hub.url + '/themes?deck=korean');
	const use = page.locator(`[data-use="${PAPER}"]`).first();
	await expect(use).toBeEnabled({ timeout: WAIT });
	await use.click();
	await expect(page.locator('[data-sonner-toast]').filter({ hasText: REFUSED })).toBeVisible(SAVED);
	expect(puts).toBe(1);
	expect(JSON.parse(await fileOf(library.repo, 'korean'))).toMatchObject({ language: 'en', theme: 'default' });
});

test('「이 덱에 쓰기」를 누른 뒤 다른 사람이 테마의 지원 언어를 바꿨으면 새 목록을 받을 때까지 기다려 적용하지 않는다', async ({ page, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	const deck = hub.url + '/api/decks/english';
	const theme = `${hub.url}/api/themes/${NIGHT}`;
	let changed = false;
	let puts = 0;
	await page.goto(hub.url + '/themes?deck=english');
	const use = page.locator(`[data-use="${NIGHT}"]`).first();
	await expect(use).toBeEnabled({ timeout: WAIT });
	await page.route(deck, async (route) => {
		if (route.request().method() === 'PUT') puts++;
		else if (!changed) {
			changed = true;
			const read = await page.request.get(theme);
			const saved = await page.request.put(theme, {
				headers: { 'Content-Type': 'application/json', 'If-Match': read.headers().etag, Origin: hub.url },
				data: JSON.stringify({ languages: ['ko'] })
			});
			expect(saved.status()).toBe(204);
		}
		await route.continue();
	});
	// 새 목록이 늦게 오는 동안에도 앞의 목록으로 적용하지 않는다
	await page.route(hub.url + '/api/themes', async (route) => {
		if (changed) await new Promise((resolve) => setTimeout(resolve, 2_000));
		await route.continue();
	});
	await use.click();
	await expect(page.locator('[data-sonner-toast]').filter({ hasText: '영어 덱에 적용할 수 없습니다.' })).toBeVisible(SAVED);
	expect([changed, puts]).toEqual([true, 0]);
	expect(JSON.parse(await fileOf(library.repo, 'english'))).toMatchObject({ language: 'en', theme: 'default' });
});

test('혼합 덱의 비교에서는 지금 쓰는 테마 다음에 두 언어를 지원하는 테마를 놓고, 한 언어만 지원하는 테마에는 알린다', async ({ page, library }) => {
	await prepare(library.repo);
	await putDeck(library.repo.root, 'plain', deckText('plain', { language: 'mixed' }, [slide('a', '냉방 부하 Cooling load 24')]));
	await library.repo.git('add', '--all');
	await library.repo.git('commit', '--quiet', '-m', '기본 테마를 쓰는 혼합 덱');
	const hub = await library.start();
	const order = () => page.locator('[data-theme-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-theme-row')));
	await page.goto(hub.url + '/themes?deck=plain');
	await expect(row(page, PAPER)).toBeVisible({ timeout: WAIT });
	expect(await order()).toEqual(['default', NIGHT, PAPER]);
	await expect(row(page, PAPER).locator('[data-language-warning]')).toHaveText(WARNED);
	await expect(row(page, NIGHT).locator('[data-language-warning]')).toHaveCount(0);
	await expect(page.locator(`[data-use="${PAPER}"]`)).toBeEnabled({ timeout: WAIT });
	// 언어를 정하지 않은 덱의 차례는 그대로다
	await page.goto(hub.url + '/themes?deck=unset');
	await expect(row(page, PAPER)).toBeVisible({ timeout: WAIT });
	expect(await order()).toEqual(['default', PAPER, NIGHT]);
});

test('새 덱에서 언어를 고르면 맞지 않는 테마로는 만들지 않고, 맞는 테마로 만들면 덱에 언어를 적는다', async ({ page, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	const posts: string[] = [];
	page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/decks/')) posts.push(request.url()); });
	await page.goto(hub.url + '/decks');
	await expect(button(page, '새 덱')).toBeEnabled({ timeout: WAIT });
	await button(page, '새 덱').click();
	await page.getByRole('button', { name: '빈 덱 만들기' }).click();
	const dialog = page.getByRole('dialog', { name: '새 덱', exact: true });
	await dialog.getByLabel('제목').fill('Summer report');
	const theme = dialog.getByLabel('테마', { exact: true });
	await expect(dialog.getByLabel('언어', { exact: true })).toHaveValue('');
	await expect(theme.locator('option').first()).toHaveText('default', { timeout: WAIT });
	await theme.selectOption(PAPER);
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await dialog.getByLabel('언어', { exact: true }).selectOption('en');
	await expect(theme.locator('option').last()).toHaveText('종이 색인 · 후보 · 한국어만 지원');
	await expect(dialog.getByRole('alert')).toHaveText(`${REFUSED} ${USABLE}default, 밤의 시야`);
	await button(dialog, '만들기').click();
	await expect(theme).toBeFocused();
	expect(posts).toEqual([]);
	// 혼합 덱에는 한 언어만 지원하는 테마도 쓸 수 있고, 다르게 보일 언어를 알린다
	await dialog.getByLabel('언어', { exact: true }).selectOption('mixed');
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await expect(dialog.getByRole('status').filter({ hasText: WARNED })).toBeVisible();
	await dialog.getByLabel('언어', { exact: true }).selectOption('en');
	await theme.selectOption(NIGHT);
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await button(dialog, '만들기').click();
	await expect(page).toHaveURL(/\/decks\/summer-report\/edit/, SAVED);
	expect(JSON.parse(await fileOf(library.repo, 'summer-report'))).toMatchObject({ language: 'en', theme: NIGHT });
});

test('덱 설정에서 언어를 정하고 되돌리면 파일이 처음과 같고, 맞지 않는 테마를 고르면 까닭을 보인다', async ({ page, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	await page.goto(hub.url + '/decks/unset/edit?panel=deck');
	const field = (name: string) => page.locator(`[data-field="${name}"]`);
	const choose = async (name: string, label: string) => {
		await field(name).click();
		await page.getByRole('option', { name: label, exact: true }).click();
	};
	await expect(field('language')).toHaveText('미확인', { timeout: WAIT });
	await expect(field('theme')).toBeEnabled({ timeout: WAIT });
	await choose('language', '영어');
	await expect.poll(async () => JSON.parse(await fileOf(library.repo, 'unset')).language, SAVED).toBe('en');
	await choose('theme', '종이 색인 · 후보 · 한국어만 지원');
	const inspector = page.locator('[data-inspector-scroll]');
	await expect(inspector.getByRole('alert')).toContainText(REFUSED);
	await expect(inspector.getByRole('alert')).toContainText(USABLE);
	await expect(field('theme')).toHaveText('default');
	// 언어를 바꾸면 앞의 까닭을 걷는다. 미확인으로 되돌린 파일은 처음과 한 바이트도 다르지 않다
	await choose('language', '미확인');
	await expect(inspector.getByRole('alert')).toHaveCount(0);
	await expect.poll(() => fileOf(library.repo, 'unset'), SAVED).toBe(DECKS.unset);
	// 테마를 고른 직후 언어를 바꿔 지금 테마가 맞지 않게 되어도 막지 않고 알린다
	const refused: string[] = [];
	page.on('response', (response) => { if (response.request().method() === 'PUT' && !response.ok()) refused.push(response.status() + ' ' + response.url()); });
	await choose('theme', '종이 색인 · 후보');
	await choose('language', '영어');
	await expect(inspector).toContainText(WARNED);
	await expect.poll(async () => JSON.parse(await fileOf(library.repo, 'unset')), SAVED).toMatchObject({ language: 'en', theme: PAPER });
	expect(refused).toEqual([]);
	await expect(page.locator('iframe').first().contentFrame().locator('html')).toHaveAttribute('lang', 'en');
});

const pick = async (page: Page, key: string) => {
	const tile = page.locator(`[data-slide="${key}"]`);
	await tile.hover();
	await tile.locator('[data-slide-pick]').click();
};

test('언어가 다른 덱에서 고른 슬라이드는 받는 테마로 미리 보이고, 혼합 덱으로 만든다', async ({ page, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	// 받는 테마로 다시 그려 달라고 청한 그림의 슬라이드와 문서 언어. 그림 요소는 받은 파일을 blob으로 걸어 주소가 남지 않는다
	const asked: string[] = [];
	page.on('request', (request) => {
		const { pathname, searchParams } = new URL(request.url());
		if (pathname.endsWith('/picture') && searchParams.has('theme')) asked.push(`${pathname.split('/')[2]}/${searchParams.get('segment')} ${searchParams.get('theme')} ${searchParams.get('lang')}`);
	});
	await page.goto(hub.url + '/slides');
	await expect(page.locator('[data-slide="korean/a"]')).toBeVisible({ timeout: WAIT });
	await pick(page, 'korean/a');
	await pick(page, 'english/a');
	const bar = page.getByRole('region', { name: '고른 슬라이드' });
	await button(bar, '새 덱 만들기').click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('언어', { exact: true })).toHaveValue('mixed');
	await dialog.getByLabel('테마', { exact: true }).selectOption(PAPER);
	const preview = dialog.locator('[data-themed-slides]');
	await expect(preview).toContainText('‘종이 색인’ 테마로 본 모습');
	await expect(preview.locator('[data-picture="drawn"]')).toHaveCount(2, { timeout: WAIT });
	// 새 덱의 창은 고른 언어와 테마로 한 번만 알리고, 그림은 새 덱의 문서 언어로 그린다
	await expect(dialog.getByRole('status').filter({ hasText: WARNED })).toBeVisible();
	await expect(preview.locator('[data-language-warning]')).toHaveCount(0);
	expect([...new Set(asked)].sort()).toEqual([`english/a ${PAPER} ko`, `korean/a ${PAPER} ko`]);
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await dialog.getByRole('textbox', { name: '제목' }).fill('Both');
	await button(dialog, '만들기').click();
	await expect(page).toHaveURL(/\/decks\/both\/edit/, SAVED);
	expect(JSON.parse(await fileOf(library.repo, 'both'))).toMatchObject({ language: 'mixed', theme: PAPER });

	// 있는 덱에 넣을 때도 그 덱의 테마로 먼저 보인다
	await page.goto(hub.url + '/slides');
	await expect(page.locator('[data-slide="mixed/a"]')).toBeVisible({ timeout: WAIT });
	await pick(page, 'english/b');
	await button(bar, '덱에 넣기').click();
	await dialog.getByRole('radio', { name: /^both/i }).check();
	await expect(preview.locator('[data-picture="drawn"]')).toHaveCount(1, { timeout: WAIT });
	await expect(preview.locator('[data-language-warning]')).toContainText('영어 글자가 다른 글꼴로');
	await expect(button(dialog, '넣기')).toBeEnabled({ timeout: WAIT });

	// 두 덱의 테마가 같아도 언어가 맞지 않으면 보인다. 맞으면 아무것도 보이지 않는다
	await page.goto(hub.url + '/slides');
	await expect(page.locator('[data-slide="kept/a"]')).toBeVisible({ timeout: WAIT });
	await pick(page, 'kept/a');
	await button(bar, '덱에 넣기').click();
	await dialog.getByRole('radio', { name: /^paper/ }).check();
	await expect(preview.locator('[data-language-warning]')).toHaveText(WARNED);
	await expect(preview.locator('[data-picture="drawn"]')).toHaveCount(1, { timeout: WAIT });
	expect(asked).toContain(`kept/a ${PAPER} ko`);
	await expect(dialog).not.toContainText('글꼴과 색은');
	await dialog.getByRole('radio', { name: /^mixed/ }).check();
	await expect(preview.locator('[data-language-warning]')).toHaveCount(0);
});

test('편집기에 붙여넣거나 넣은 다른 덱의 슬라이드도 언어가 맞지 않으면 한 줄로 알린다', async ({ page, context, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(hub.url).origin });
	const line = page.locator('[data-editor-list] [data-segment-id]');
	const notice = page.locator('[data-sonner-toast]').filter({ hasText: WARNED });
	const copyFrom = async (id: string) => {
		await page.goto(`${hub.url}/decks/${id}/edit`);
		await line.first().click({ timeout: WAIT });
		await page.keyboard.press('ControlOrMeta+c');
		await expect(page.getByText('슬라이드 1장을 복사했습니다.').first()).toBeVisible();
	};
	const paste = async (count: number) => {
		await line.first().click({ timeout: WAIT });
		await page.keyboard.press('ControlOrMeta+v');
		await expect(line).toHaveCount(count);
	};
	await copyFrom('korean');
	await page.goto(hub.url + '/decks/paper/edit');
	await paste(2);
	await copyFrom('kept');
	// 같은 덱에서 복사한 것은 알리지 않는다
	await paste(2);
	await expect(notice).toHaveCount(0);
	await page.goto(hub.url + '/decks/paper/edit');
	await expect(line).toHaveCount(2, { timeout: WAIT });
	await paste(3);
	await expect(notice).toBeVisible();

	await page.goto(hub.url + '/decks/paper/edit');
	await expect(line).toHaveCount(3, { timeout: WAIT });
	await expect(notice).toHaveCount(0);
	await button(page, '슬라이드 추가').first().click();
	const browser = page.locator('[data-editor-list] [data-scene-browser]');
	await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
	await browser.locator('[data-made-slide="english/a"]').click({ timeout: WAIT });
	await expect(line).toHaveCount(4);
	await expect(notice).toBeVisible();
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('덱 설정의 고르개와 목록의 줄은 손가락으로 누를 만큼 높고 화면을 넘지 않는다', async ({ page, library }) => {
		await prepare(library.repo);
		const hub = await library.start();
		await page.goto(hub.url + '/decks/kept/edit?panel=deck');
		const fields = page.locator('[data-inspector-scroll] [data-slot="select-trigger"]');
		await expect(page.locator('[data-field="theme"]')).toBeEnabled({ timeout: WAIT });
		await expect(page.locator('[data-inspector-scroll]')).toContainText(WARNED);
		const boxes = await fields.evaluateAll((all) => all.map((field) => field.getBoundingClientRect()).map(({ height, left, right }) => ({ height, left, right })));
		expect(boxes.length).toBeGreaterThan(1);
		for (const { height, left, right } of boxes) {
			expect(height).toBeGreaterThanOrEqual(44);
			expect(left).toBeGreaterThanOrEqual(0);
			expect(right).toBeLessThanOrEqual(390);
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
		await page.locator('[data-field="language"]').tap();
		const option = page.getByRole('option', { name: '한국어', exact: true });
		await expect(option).toBeVisible();
		await expect.poll(async () => (await option.boundingBox())?.height).toBeGreaterThanOrEqual(44);
	});
});

/** 화면의 글을 실제로 그린 글꼴. 문서가 싣지 않은 글꼴이 하나라도 있으면 이름 앞에 *를 붙인다. */
async function drawnFonts(page: Page) {
	await page.evaluate(() => document.fonts.ready.then(() => undefined));
	const client = await page.context().newCDPSession(page);
	await client.send('DOM.enable');
	await client.send('CSS.enable');
	const { root } = await client.send('DOM.getDocument');
	const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.ph-theme' });
	const { nodeIds } = await client.send('DOM.querySelectorAll', { nodeId, selector: '*' });
	const used = await Promise.all(nodeIds.map((id) => client.send('CSS.getPlatformFontsForNode', { nodeId: id })));
	return [...new Set(used.flatMap(({ fonts }) => fonts.map(({ familyName, isCustomFont }) => (isCustomFont ? '' : '*') + familyName.split(' ')[0])))];
}

test('발표 화면과 오프라인 파일, PDF는 덱의 언어를 적고, 네트워크 없이도 테마의 글꼴로 그린다', async ({ page, context, library }) => {
	await prepare(library.repo);
	const hub = await library.start();
	const expected = { english: 'en', korean: 'ko', mixed: 'ko', unset: 'ko' };
	for (const [id, lang] of Object.entries(expected)) {
		await page.goto(`${hub.url}/decks/${id}/present`);
		await expect(page.locator('html'), id).toHaveAttribute('lang', lang);
		await expect(page.locator('.ph-stage h1').first(), id).toBeVisible({ timeout: WAIT });
		await expect(page.locator('.ph-controls'), id).toHaveAttribute('lang', 'ko');
		expect(await drawnFonts(page), id).toEqual(['Pretendard']);
	}
	const out = dirname(library.repo.root);
	const run = promisify(execFile);
	for (const id of ['english', 'mixed'] as const) {
		await run(process.execPath, ['build/bake.js', id, '--content', library.repo.root, '--out', join(out, 'baked-' + id + '.html')], {
			cwd: HUB, env: { ...process.env, INIT_CWD: HUB, HUB_CACHE_DIR: join(out, 'bake-cache') }
		});
		const pdf = join(out, id + '.pdf');
		await run(process.execPath, ['build/pdf.js', id, '--content', library.repo.root, '--out', pdf, '--engine', 'chromium'], {
			cwd: HUB, env: { ...process.env, INIT_CWD: HUB, HUB_CACHE_DIR: join(out, 'bake-cache') }
		});
		expect((await PDFDocument.load(await readFile(pdf))).catalog.get(PDFName.of('Lang'))?.toString(), id).toBe(`(${expected[id]})`);
	}
	await context.setOffline(true);
	for (const id of ['english', 'mixed'] as const) {
		await page.goto(pathToFileURL(join(out, 'baked-' + id + '.html')).href);
		await expect(page.locator('html'), id).toHaveAttribute('lang', expected[id]);
		await expect(page.locator('.ph-stage h1').first(), id).toBeVisible({ timeout: WAIT });
		expect(await drawnFonts(page), id).toEqual(['Pretendard']);
	}
});
