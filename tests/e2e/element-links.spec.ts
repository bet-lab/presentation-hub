import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { tempDir } from '../helpers/build.ts';
import { book, button, first, open, test } from './editor-list-fixture.ts';

const talk = {
	...book, id: 'links', title: '연구 발표', firstPage: 7,
	runs: [{ id: 'short', name: '요약', segments: ['a', 'b'] }],
	segments: [
		{ ...first, props: { title: '목차' }, beats: [{ at: 0.5 }, { at: 1 }], links: [{ at: '/title', to: { segment: 'c' } }] },
		{ ...first, id: 'b', props: { title: '방법' } },
		{ ...first, id: 'hidden', props: { title: '배포에서 빠질 문구' }, skip: true as const },
		{ ...first, id: 'c', props: { title: '결론' }, links: [{ at: '/title', to: { url: 'https://example.org/' } }] },
		{ ...first, id: 'd', props: { title: '부록' } }
	]
};
test.use({ more: { decks: [talk] }, actionTimeout: 15_000, viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);
const heading = (page: Page) => page.locator('.ph-stage:not([inert]) h1');
const wait = { timeout: 45_000 };

test('중간 멈춤에서 링크를 눌러 두 창을 옮기고 이전으로 돌아와 한 칸만 넘긴다', async ({ page, site }) => {
	await page.goto(site.url + '/decks/links/present?run=');
	await ready(page);
	const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);
	await page.keyboard.press('PageDown');
	await ready(page);
	await expect(page).toHaveURL(/&at=1$/);
	await expect(heading(page)).toHaveAttribute('role', 'link');
	await heading(page).click();
	await expect(page).toHaveURL(/&at=5$/);
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('3', wait);
	await view.keyboard.press('PageUp');
	await expect(page).toHaveURL(/&at=1$/);
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('1', wait);
	await ready(page);
	await page.keyboard.press('Space');
	await expect(page).toHaveURL(/&at=2$/);
	await ready(page);
	await heading(page).press('Enter');
	await expect(page).toHaveURL(/&at=5$/);
	await ready(page);
	await expect(heading(page)).not.toBeFocused();
	await page.context().route('https://example.org/**', route => route.abort());
	const [external] = await Promise.all([page.waitForEvent('popup'), heading(page).click()]);
	await external.close();
	await expect(page).toHaveURL(/&at=5$/);
	await page.keyboard.press('PageUp');
	await expect(page).toHaveURL(/&at=2$/);
});

test('링크 위에서도 레이저·펜·확대·가리켜 요청하기가 먼저 입력을 받는다', async ({ page, site }) => {
	await page.goto(site.url + '/decks/links/present?run=');
	await ready(page);
	await expect(heading(page)).toHaveAttribute('role', 'link');
	for (const [key, selector] of [
		['l', '.ph-drawing[data-tool=laser]'], ['d', '.ph-drawing[data-tool=pen]'],
		['z', '.ph-zoom-hint'], ['r', '.ph-pointing']
	]) {
		await page.keyboard.press(key);
		await expect(page.locator(selector)).toBeVisible();
		const box = await heading(page).boundingBox();
		if (!box) throw new Error('제목이 보이지 않습니다.');
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await ready(page);
		await expect(page).toHaveURL(/&at=0$/);
		await page.keyboard.press('Escape');
	}
});

test('구성 밖 링크를 눌러도 넘어가지 않는다', async ({ page, site }) => {
	await page.goto(site.url + '/decks/links/present?run=short');
	await ready(page);
	await expect(heading(page)).toHaveAttribute('aria-disabled', 'true');
	await heading(page).click({ force: true });
	await expect(page.locator('.ph-missing-notice[role=status]')).toContainText('링크가 꺼져 있습니다.');
	await expect(page).toHaveURL(/&at=0$/);
});

test('제목 링크를 웹 주소로 바꾸고 지운 뒤 다시 연결한다', async ({ page, site }) => {
	await open(page, site, talk);
	const title = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert]) h1');
	await expect(title).toBeVisible(wait);
	await expect(page.locator('[data-element-hint]')).toBeVisible(wait);
	const box = await title.boundingBox();
	if (!box) throw new Error('제목이 보이지 않습니다.');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	const panel = page.locator('[data-element-link]');
	const kind = panel.getByRole('combobox', { name: '링크', exact: true });
	const slides = panel.getByRole('combobox', { name: '대상 슬라이드' });
	await expect(slides).toHaveValue('c');
	await expect(panel).toContainText('요약');
	await slides.selectOption('hidden');
	await expect(panel).toContainText('발표에서 제외해');
	await kind.selectOption('web');
	const address = panel.getByRole('textbox', { name: '웹 주소' });
	await address.fill('file:///bad');
	await button(panel, '적용').click();
	await expect(panel).toContainText('https');
	await address.fill('https://example.org/ref');
	await button(panel, '적용').click();
	const links = async () => (await (await page.request.get(site.url + '/api/decks/links')).json()).segments[0].links;
	await expect.poll(links, wait).toEqual([{ at: '/title', to: { url: 'https://example.org/ref' } }]);
	await button(panel, '링크 삭제').click();
	await expect.poll(links, wait).toBeUndefined();
	await kind.selectOption('slide');
	await slides.selectOption('b');
	await expect.poll(links, wait).toEqual([{ at: '/title', to: { segment: 'b' } }]);
});

test('오프라인 HTML과 ZIP에서 대상과 출발 멈춤을 찾고 제외한 내용은 싣지 않는다', async ({ browser, site }) => {
	for (const mode of ['inline', 'folder'] as const) {
		const { dir, cleanup } = await tempDir('ph-element-links-');
		const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
		try {
			const file = await bake(dir, talk.id, mode, site.root);
			expect((await readFile(new URL(file.url), 'utf8')).includes('배포에서 빠질 문구')).toBe(false);
			const check = await offline(page, file);
			if (mode === 'inline') await heading(page).tap();
			else {
				const box = await heading(page).boundingBox();
				if (!box) throw new Error('제목이 보이지 않습니다.');
				await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 + 20);
			}
			await expect(heading(page)).toHaveText('결론', wait);
			await ready(page);
			await page.keyboard.press('ArrowLeft');
			await expect(heading(page)).toHaveText('목차', wait);
			check();
		} finally {
			await page.context().close();
			await cleanup();
		}
	}
});
