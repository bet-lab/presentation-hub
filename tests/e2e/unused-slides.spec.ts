/** 어느 덱에도 없는 슬라이드를 「슬라이드」 화면의 맨 아래에서 골라 삭제하고 되돌린다. 실제 Git에 커밋된 결과와 초점, 손가락 화면의 자리를 함께 본다. */
import { expect, type Page } from '@playwright/test';
import { axe, hydratedNarrow } from '../helpers/hub-screen.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { article, book, button, test, type Site } from './editor-list-fixture.ts';

/** 첫 세대를 짓고 쓰지 않는 장면을 가리는 동안 기다린다 */
const WAIT = { timeout: 60_000 };
/** 삭제와 되돌리기도 저장처럼 남은 내용을 지어 검사한 뒤에 끝난다 */
const LANDED = { timeout: 90_000 };

/** 덱이 쓰지 않는 장면의 두 파일. of는 원본으로 삼는 장면이다 */
const scene = (id: string, name: string, of?: string) => ({
	[`scenes/${id}/scene.ts`]: sceneTs(id).replace(`name: '${id}'`, `name: '${name}'` + (of ? `, variantOf: '${of}'` : '')),
	[`scenes/${id}/Scene.svelte`]: sceneSvelte(name)
});
test.use({ more: { files: { ...scene('wave', '물결'), ...scene('grid', '격자'), ...scene('grid--dense', '촘촘한 격자', 'grid') } } });
test.setTimeout(240_000);

const unused = (page: Page) => page.getByRole('region', { name: '덱에 없는 슬라이드', exact: true });
const tiles = (page: Page) => unused(page).getByRole('listitem');
const bar = (page: Page) => page.getByRole('region', { name: '덱에 없는 슬라이드에서 고른 것' });
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const changed = async ({ git }: Site, from: string) => (await git('diff', '--name-status', from, 'HEAD')).trim();

test.describe('데스크톱', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('첫 알림 연결이 실패해도 목록은 보이고, 다시 붙으면 구독 전에 저장한 덱과 쓰기 시작한 장면을 함께 반영한다', async ({ page, site }) => {
		const saved = Promise.withResolvers<void>();
		await page.route('**/events', async (route) => {
			await saved.promise;
			await route.fulfill({ status: 503 });
		}, { times: 1 });
		const reads = ['/slides.json', '/api/scenes/unused'].map((path) => page.waitForResponse(site.url + path, WAIT));
		const slide = page.locator('[data-slide="article/opening"]');
		try {
			await page.goto(site.url + '/slides', { waitUntil: 'domcontentloaded' });
			await expect(slide).toContainText('글의 시작', WAIT);
			await expect(tiles(page)).toHaveCount(3, WAIT);
			const api = site.url + '/api/decks/article';
			const current = await page.request.get(api);
			const written = await page.request.put(api, {
				headers: { origin: site.url, 'if-match': current.headers().etag },
				data: { ...article, segments: [{ ...article.segments[0], scene: 'wave', props: { title: '물결로 바뀐 글' } }] }
			});
			expect(written.status(), await written.text()).toBe(204);
		} finally {
			saved.resolve();
		}
		await expect(slide).toContainText('물결로 바뀐 글', { timeout: 15_000 });
		await expect(tiles(page)).toHaveCount(2);
		await expect(unused(page).locator('[data-unused-scene="wave"]')).toHaveCount(0);
		for (const response of await Promise.all(reads)) expect(response.headers()['x-hub-event-revision']).toBeTruthy();
	});

	test('모든 덱을 볼 때만 맨 아래에 나오고, 고른 것을 변형까지 한 커밋으로 삭제하고 되돌린다', async ({ page, site }) => {
		const before = (await site.git('rev-parse', 'HEAD')).trim();
		await page.goto(site.url + '/slides');
		await expect(unused(page)).toContainText('3장 · 어느 덱에도, 버전에도 없습니다.', WAIT);
		await expect(tiles(page)).toHaveCount(3);
		const [last, section] = [await page.locator('[data-slide]').last().boundingBox(), await unused(page).boundingBox()];
		// 덱이 적어 목록이 창보다 짧아도 그 사이를 비우지 않고 바로 잇는다
		const gap = (section?.y ?? Infinity) - (last?.y ?? 0) - (last?.height ?? 0);
		expect(gap).toBeGreaterThanOrEqual(0);
		expect(gap).toBeLessThan(80);

		// 덱 하나를 보거나 찾는 동안에는 덱의 슬라이드만 보인다
		const deck = page.getByRole('combobox', { name: '덱' });
		await deck.selectOption({ label: book.title });
		await expect(unused(page)).toHaveCount(0);
		await deck.selectOption('');
		await expect(tiles(page)).toHaveCount(3);
		const search = page.getByRole('searchbox', { name: '슬라이드 검색' });
		await search.fill('처음');
		await expect(unused(page)).toHaveCount(0);
		await search.fill('');
		await expect(tiles(page)).toHaveCount(3);
		// 주소에 남은 없는 덱은 모든 덱을 보는 것이다
		await page.goto(site.url + '/slides?from=no-such-deck');
		await expect(tiles(page)).toHaveCount(3, WAIT);
		await expect(unused(page).locator('[data-unused-scene="grid"]')).toContainText('1장도 함께 삭제: 촘촘한 격자');

		await button(page, '「격자」 고르기').click();
		await expect(button(page, '「촘촘한 격자」 고르기')).toHaveAttribute('aria-pressed', 'true');
		await expect(bar(page)).toContainText('2장 고름');
		expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);

		// 서버는 삭제했는데 답이 오지 않으면 화면이 삭제했는지 물어 그 커밋을 받는다. 되돌리기도 그대로 할 수 있다
		await page.route('**/api/scenes/removals', async (route) => {
			await route.fetch();
			await route.abort('connectionreset');
		}, { times: 1 });
		await button(bar(page), '삭제').press('Enter');
		await expect(tiles(page)).toHaveCount(1);
		await expect(bar(page)).toHaveCount(0);
		await expect(unused(page)).toBeFocused();
		await expect(toast(page, '슬라이드 2장을 삭제했습니다.')).toBeVisible(LANDED);
		expect((await changed(site, before)).split('\n')).toEqual(['grid--dense/Scene.svelte', 'grid--dense/scene.ts', 'grid/Scene.svelte', 'grid/scene.ts']
			.map((file) => 'D\tscenes/' + file));
		expect((await site.git('rev-list', '--count', before + '..HEAD')).trim()).toBe('1');

		await button(page, '되돌리기').click();
		await expect(toast(page, '슬라이드 2장을 되돌렸습니다.')).toBeVisible(LANDED);
		await expect(tiles(page)).toHaveCount(3, WAIT);
		expect(await changed(site, before)).toBe('');
		expect(await site.git('status', '--porcelain')).toBe('');
	});
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('그림을 눌러 고르고, 서버가 거절하면 까닭을 알리고 목록에 다시 보이며, 모두 삭제하면 구역이 없어진다', async ({ page, site }) => {
		await page.goto(site.url + '/slides');
		await hydratedNarrow(page);
		await expect(tiles(page)).toHaveCount(3, WAIT);
		const wave = button(page, '「물결」 고르기');
		await wave.scrollIntoViewIfNeeded();
		await wave.tap();
		await expect(bar(page)).toContainText('1장 고름');
		await button(bar(page), '모두 고르기').tap();
		await expect(bar(page)).toContainText('3장 고름');
		for (const target of [wave, button(bar(page), '모두 해제'), button(bar(page), '삭제')]) {
			const { width = 0, height = 0 } = await target.boundingBox() ?? {};
			expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
		}
		const { x = -1, y = -1, width = 0, height = 0 } = await bar(page).boundingBox() ?? {};
		expect(x >= 0 && x + width <= 390 && y >= 0 && y + height <= 844).toBe(true);

		const refusal = '쓰는 곳이 있어 삭제하지 않았습니다. 「물결」(덱 「책」)';
		const used = [{ id: 'wave', name: '물결', users: '덱 「책」' }];
		await page.route('**/api/scenes/removals', (route) => route.fulfill({ status: 409, json: { message: refusal, used } }), { times: 1 });
		await button(bar(page), '삭제').tap();
		await expect(toast(page, refusal)).toBeVisible(WAIT);
		await expect(tiles(page)).toHaveCount(3);
		// 쓰는 것만 빼고 다시 골라 두어 처음부터 고르지 않는다
		await expect(bar(page)).toContainText('2장 고름');
		await expect(wave).toHaveAttribute('aria-pressed', 'false');
		await button(page, '알림 닫기').tap();
		await expect(toast(page, refusal)).toHaveCount(0);

		await button(bar(page), '모두 고르기').tap();
		await button(bar(page), '삭제').tap();
		await expect(unused(page)).toHaveCount(0);
		// 초점이 사라진 구역과 함께 없어지지 않는다
		await expect(page.locator('main:focus')).toHaveCount(1);
		await expect(toast(page, '슬라이드 3장을 삭제했습니다.')).toBeVisible(LANDED);
		expect((await site.git('ls-tree', '--name-only', 'HEAD', 'scenes')).trim()).toBe('');
	});
});
