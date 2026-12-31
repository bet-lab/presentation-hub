/** 덱의 언어와 테마의 지원 언어. 새 덱, 테마 적용, 덱 설정, 슬라이드 모으기가 같은 규칙을 쓰고, 발표 문서와 오프라인 파일이 덱의 언어와 테마의 글꼴을 갖는지 본다. */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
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
	unset: deckText('unset', {}, [slide('a', '언어를 정하지 않은 덱')])
};

/** 종이 색인은 한국어만 지원하는 것으로 두고, 언어가 다른 덱 넷을 커밋한다. */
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

	// 화면을 거치지 않은 저장도 같은 까닭으로 거절하고, 그 덱의 다른 편집은 막지 않는다
	const api = hub.url + '/api/decks/english';
	const read = await page.request.get(api);
	const headers = { origin: hub.url, 'if-match': read.headers().etag, 'x-deck-operations': 'setDeck' };
	const refused = await page.request.put(api, { headers, data: { ...await read.json(), theme: PAPER } });
	expect(refused.status()).toBe(422);
	expect(await refused.text()).toContain(REFUSED);
	expect(await fileOf(library.repo, 'english')).toBe(DECKS.english);
	expect((await page.request.put(api, { headers, data: { ...await read.json(), title: 'English deck' } })).status()).toBe(204);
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
	await choose('theme', '종이 색인 · 후보');
	await expect(field('theme')).toHaveText('종이 색인 · 후보');
	// 이미 쓰는 테마가 맞지 않게 되면 막지 않고 알린다
	await expect.poll(async () => JSON.parse(await fileOf(library.repo, 'unset')).theme, SAVED).toBe(PAPER);
	await choose('language', '영어');
	await expect(inspector).toContainText('영어 글자가 다른 글꼴로 보일 수 있습니다.');
	await expect.poll(async () => JSON.parse(await fileOf(library.repo, 'unset')), SAVED).toMatchObject({ language: 'en', theme: PAPER });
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
	await expect(preview.locator('[data-language-warning]')).toHaveText('‘종이 색인’ 테마는 한국어만 지원합니다. 영어 글자가 다른 글꼴로 보일 수 있습니다.');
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

test('발표 화면과 오프라인 파일은 덱의 언어를 lang에 적고, 네트워크 없이도 테마의 글꼴로 그린다', async ({ page, context, library }) => {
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
	}
	await context.setOffline(true);
	for (const id of ['english', 'mixed'] as const) {
		await page.goto(pathToFileURL(join(out, 'baked-' + id + '.html')).href);
		await expect(page.locator('html'), id).toHaveAttribute('lang', expected[id]);
		await expect(page.locator('.ph-stage h1').first(), id).toBeVisible({ timeout: WAIT });
		expect(await drawnFonts(page), id).toEqual(['Pretendard']);
	}
});
