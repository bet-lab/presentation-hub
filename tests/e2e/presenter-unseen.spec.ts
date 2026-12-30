import { expect, test, type Page, type Route } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 발표 중에 허브와 끊겨 다음 슬라이드를 불러오지 못했을 때. 청중 화면은 앞 그림 그대로이고 글을 띄우지 않으며, 발표자 보기의 번호와
// 노트도 그 자리에 머물고 무엇을 할지 알린다. 예제 덱(demo)의 셋째 슬라이드(자리 5)의 장면 코드만 막는다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const WAIT = { timeout: 10_000 };

/** 덱의 구간 번호가 쓰는 장면 코드의 주소. 그 앞 구간도 쓰는 장면이면 막을 수 없다 */
const sceneOf = (page: Page, segment: number): Promise<string> =>
	page.evaluate((index) => {
		const boot = JSON.parse(document.getElementById('ph-boot')?.textContent ?? '') as {
			deck: { segments: { scene: string }[] }; scenes: Record<string, { js: string }>;
		};
		const { segments } = boot.deck;
		const scene = segments[index]?.scene ?? '';
		if (segments.slice(0, index).some((before) => before.scene === scene)) throw new Error('앞 구간도 쓰는 장면이다');
		return boot.scenes[scene]?.js ?? '';
	}, segment);

/** 청중에게 보이는 무대의 글 */
const audience = (stage: Page): Promise<string> => stage.locator('body').innerText();

/** 알림에 가린 노트의 글줄 수 */
const hiddenNotes = (presenter: Page): Promise<number> =>
	presenter.evaluate(() => {
		const status = document.querySelector('.ph-presenter-missed')?.getBoundingClientRect();
		const body = document.querySelector('.ph-presenter-notes-body');
		if (status === undefined || body === null) throw new Error('알림이나 노트가 없다');
		const range = document.createRange();
		range.selectNodeContents(body);
		return [...range.getClientRects()].filter(({ left, right, top, bottom }) =>
			left < status.right && right > status.left && top < status.bottom && bottom > status.top).length;
	});

test('다음 슬라이드를 불러오지 못하면 청중 화면과 번호가 그대로 있고, 발표자 보기가 알리며, 다음을 다시 누르면 이어 간다', async ({ page, context }) => {
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=0`);
	await page.evaluate(() => window.__deck.ready());
	const url = await sceneOf(page, 2);
	let offline = true;
	await context.route(`**${new URL(url, page.url()).pathname}`, (route: Route) => (offline ? route.abort() : route.continue()));
	await page.goto('about:blank');
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=4`);
	// 이웃 구간을 미리 올리지 못해도 서 있는 자리는 그려진다
	await page.evaluate(() => window.__deck.ready().catch(() => undefined));
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await presenter.setViewportSize({ width: 1440, height: 900 });
	const place = presenter.locator('.ph-presenter-place-now');
	const status = presenter.getByRole('status');
	await expect(place).toHaveText('2', WAIT);
	await expect(status).toBeEmpty();
	const notes = await presenter.locator('.ph-presenter-notes-body').innerText();
	const before = await audience(page);

	await presenter.keyboard.press('PageDown');
	await expect(status).toHaveText('3번 슬라이드를 불러오지 못했습니다. 청중 화면은 그대로입니다. 다음을 누르면 다시 불러옵니다.', WAIT);
	await expect(place).toHaveText('2');
	expect(await presenter.locator('.ph-presenter-notes-body').innerText()).toBe(notes);
	expect(await audience(page)).toBe(before);
	await expect(page).toHaveURL(/&at=4$/);
	// 데스크톱, 세운 태블릿, 세운 휴대폰, 눕힌 휴대폰. 알림이 떠 있어도 노트의 글이 모두 보인다
	for (const [width, height] of [[1440, 900], [768, 1024], [360, 640], [844, 390]] as const) {
		await presenter.setViewportSize({ width, height });
		await expect.poll(() => hiddenNotes(presenter), `${width}×${height}`).toBe(0);
	}
	await presenter.setViewportSize({ width: 1440, height: 900 });

	offline = false;
	await presenter.keyboard.press('PageDown');
	await expect(place).toHaveText('3', WAIT);
	await expect(status).toBeEmpty();
	await expect(page).toHaveURL(/&at=5$/);
	expect(await audience(page)).not.toBe(before);
});

test('그림을 읽지 못하면 발표자에게만 알리고 다시 읽히면 안내를 거둔다', async ({ page }) => {
	await page.route('**/media/**', (route) => route.abort());
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=5`);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-stage:not([inert]) [data-media-unread]')).toBeVisible();
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const status = presenter.getByRole('status');
	await expect(status).toContainText('3번 슬라이드', WAIT);
	await expect(status).toContainText('청중에게는 빈자리로 보입니다.');
	expect(await audience(page)).not.toContain('빈자리');
	for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
		await presenter.setViewportSize(size);
		const frame = presenter.locator('.ph-presenter-now .ph-presenter-frame');
		await expect.poll(async () => {
			const notice = await status.boundingBox();
			const slide = await frame.boundingBox();
			return notice && slide && Math.abs(notice.x - slide.x) < 1 && notice.y + notice.height + 2 <= slide.y;
		}).toBe(true);
	}
	await page.unroute('**/media/**');
	await page.reload();
	await page.evaluate(() => window.__deck.ready());
	await expect(status).toBeEmpty(WAIT);
	await presenter.keyboard.press('PageUp');
	await expect(page).toHaveURL(/&at=4$/, WAIT);
});

test('사용자 장면의 그림과 영상 오류를 알리되 숨은 그림은 뺀다', async ({ page }) => {
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=4`);
	await page.evaluate(() => window.__deck.ready());
	const stage = page.locator('.ph-stage:not([inert])');
	await stage.evaluate((root) => {
		const img = new Image(100, 100);
		img.style.cssText = 'position:absolute;top:0;left:0';
		img.src = 'data:image/png,broken';
		root.append(img);
	});
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const status = presenter.getByRole('status');
	await expect(status).toContainText('2번 슬라이드', WAIT);
	await stage.locator('img[src^="data:image/png,broken"]').evaluate((img) => { img.style.opacity = '0'; });
	await expect(status).toBeEmpty(WAIT);
	await stage.evaluate((root) => {
		const video = document.createElement('video');
		video.style.cssText = 'position:absolute;top:0;left:0';
		video.src = 'data:video/mp4,broken';
		root.append(video);
	});
	await expect(status).toContainText('2번 슬라이드', WAIT);
	await stage.locator('video[src^="data:video/mp4,broken"]').evaluate((video) => video.remove());
	await expect(status).toBeEmpty(WAIT);
	// 주소가 빈 영상과 크기를 잃은 그림, source만 둔 영상
	await stage.evaluate((root) => { root.insertAdjacentHTML('beforeend', '<video data-case src="" style="position:absolute;top:0;left:0"></video>'); });
	await page.waitForTimeout(1500);
	await expect(status).toBeEmpty();
	for (const html of [
		'<img data-case alt="" src="data:image/png,x" style="display:block;position:absolute;top:0;left:0;width:100%;height:auto">',
		'<video data-case style="position:absolute;top:0;left:0"><source src="data:video/mp4,x" type="video/mp4"></video>'
	]) {
		await stage.evaluate((root, markup) => { root.insertAdjacentHTML('beforeend', markup); }, html);
		await expect(status).toContainText('2번 슬라이드', WAIT);
		await stage.evaluate((root) => { root.querySelectorAll('[data-case]').forEach((item) => item.remove()); });
		await expect(status).toBeEmpty(WAIT);
	}
});
