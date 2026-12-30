/** 실제 명령으로 구운 예제 둘을 허브와 네트워크 없이 발표한다. 모든 창과 두 캡처 틀의 요청을 함께 검사한다. */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkPresentKeys } from '../helpers/present-keys.ts';
import { expect, test, type Page } from '@playwright/test';
import { bake, offline, ready, type Exported } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';
import { themeCss, themeRoot } from '../helpers/theme.ts';
import { recordWakes, wakes } from '../helpers/wakes.ts';

const LIVE = '.ph-stage:not([inert])';
const VIEW = 'main.ph-presenter';
const TIME = { timeout: 10_000 };
const BOARD = '작은 규칙이 무늬가 되기까지';
const TITLE = '규칙은 전체를 모른다';
const COLUMNS = '한 줄짜리 규칙, 끝없는 변화';
const HEADINGS = [BOARD, BOARD, BOARD, BOARD, TITLE, COLUMNS, BOARD, BOARD, BOARD];
const PAN = [0, 1, 2, 3, null, null, 3, 4, 5];

/** 두 단 장면의 .points li 는 Svelte 가 붙인 클래스까지 세면 사용자 테마의 li 규칙과 명시도가 같다. */
async function listStyle(page: Page, url: string) {
	await page.goto(url);
	await ready(page);
	return page.locator(LIVE + ' .ph-theme[data-theme="brand"] .two-column li').first().evaluate((item) => {
		const style = getComputedStyle(item);
		const order: string[] = [];
		for (const sheet of document.styleSheets) {
			for (const rule of sheet.cssRules) {
				if (!(rule instanceof CSSStyleRule)) continue;
				if (rule.selectorText === '.ph-stage') order.push('player');
				if (rule.style.display && item.matches(rule.selectorText)) {
					if (rule.style.display === 'block') order.push('theme');
					if (rule.style.display === 'grid') order.push('scene');
				}
			}
		}
		return { display: style.display, fontSize: style.fontSize, order };
	});
}

test('사용자 테마와 장면 CSS 의 명시도가 같을 때 허브와 두 굽기 형식 모두 장면 규칙을 적용한다', async ({ page }, info) => {
	test.setTimeout(90_000);
	const content = await copyExampleContent();
	const work = await tempDir('ph-style-order-');
	try {
		const theme = join(content.root, 'themes/brand');
		await mkdir(theme, { recursive: true });
		await writeFile(join(theme, 'theme.css'), themeCss('brand', `${themeRoot('brand')} li { display: block; font-size: 38px; }`));
		const file = join(content.root, 'decks/demo/deck.json');
		const deck = JSON.parse(await readFile(file, 'utf8'));
		deck.theme = 'brand';
		deck.segments = deck.segments.filter((segment: { scene: string }) => segment.scene === 'two-column');
		await writeFile(file, JSON.stringify(deck));
		const hub = await startHub({ content: content.root });
		try {
			const live = await listStyle(page, hub.url + '/decks/demo/present');
			const inline = await listStyle(page, (await bake(work.dir, 'demo', 'inline', content.root)).url);
			const folder = await listStyle(page, (await bake(work.dir, 'demo', 'folder', content.root)).url);
			await info.attach('style-order', { body: JSON.stringify({ live, inline, folder }), contentType: 'application/json' });
			expect(live).toEqual({ display: 'grid', fontSize: '16px', order: ['player', 'theme', 'scene'] });
			expect({ inline, folder }).toEqual({ inline: live, folder: live });
		} finally {
			await hub.close();
		}
	} finally {
		await work.cleanup();
		await content.cleanup();
	}
});

/** 해시를 적은 시각과 화면을 다 그린 시각이 다르므로 둘 다 기다린다. */
async function at(page: Page, stop: number, ...presenters: Page[]): Promise<void> {
	await expect(page).toHaveURL(new RegExp('[&]at=' + stop + '$'), TIME);
	await ready(page);
	for (const presenter of presenters) {
		await expect(presenter.locator(VIEW)).toHaveAttribute('data-link', 'linked', TIME);
		await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', String(stop), TIME);
		// 슬라이드 번호는 지금 자리가 든 묶음의 첫 칸에 적힌 수와 같다
		const slide = await presenter.locator('.ph-presenter-segment:has([aria-current="step"]) .ph-presenter-stop[data-beat="0"]').innerText();
		await expect(presenter.locator('.ph-presenter-place-now')).toHaveText(slide);
	}
}

const seconds = async (presenter: Page): Promise<number> =>
	((await presenter.locator('.ph-presenter-clock').textContent()) ?? '').split(':').reduce((sum, part) => sum * 60 + Number(part), 0);

/** 사용자가 키를 누르거나 차단 뒤 단추를 누를 때에만 팝업이 열린다. 단추는 마우스를 움직이면 보인다. */
async function openView(stage: Page, retry = false): Promise<Page> {
	if (retry) await stage.mouse.move(400, 300);
	const [presenter] = await Promise.all([
		stage.waitForEvent('popup'),
		retry ? stage.getByRole('button', { name: '발표자 보기' }).click() : stage.keyboard.press('p')
	]);
	await expect(presenter.locator(VIEW)).toHaveAttribute('data-link', 'linked', TIME);
	const url = new URL(stage.url());
	const token = new URLSearchParams(url.hash.slice(1)).get('s');
	url.hash = '#presenter&s=' + token;
	expect(presenter.url()).toBe(url.href);
	return presenter;
}

/** 현재 틀과 다음 틀이 다른 캡처 무대인지, 빠르게 넘긴 뒤 마지막 요청을 그렸는지 확인한다. */
async function preview(presenter: Page, which: 'now' | 'next', title: string): Promise<void> {
	const box = presenter.locator('.ph-presenter-' + which + ' .ph-presenter-frame');
	await expect(box).toHaveAttribute('data-state', 'shown', TIME);
	await expect(box.frameLocator('iframe').locator(LIVE).locator('h1, h2')).toHaveText(title, TIME);
}

/** 발표자 창에서 독립 포트 하나를 더 맺고 같은 일련번호를 두 번 전한다. 뒤이은 시계 초기화가 처리되면 둘 모두 닿은 것이다. */
async function sendDuplicate(presenter: Page): Promise<void> {
	await presenter.evaluate(() => new Promise<void>((resolve, reject) => {
		const { port1, port2 } = new MessageChannel();
		const token = new URLSearchParams(location.hash.slice(1)).get('s');
		const timeout = setTimeout(() => reject(new Error('확인 응답 또는 상태가 오지 않았다')), 8_000);
		const win = '0123456789abcdef0123456789abcdef';
		let sent = false;
		port1.onmessage = ({ data }) => {
			if (data.t === 'ack') port1.postMessage({ t: 'ack' });
			if (data.t !== 'state') return;
			const { restart, elapsedMs } = data.state;
			if (!sent) {
				sent = true;
				const next = { t: 'cmd', cmd: { win, restart, seq: 1, kind: 'next' } };
				port1.postMessage(next);
				port1.postMessage(next);
				port1.postMessage({ t: 'cmd', cmd: { win, restart, seq: 2, kind: 'resetClock' } });
			} else if (elapsedMs < 500) {
				port1.postMessage({ t: 'bye', win });
				clearTimeout(timeout);
				port1.close();
				resolve();
			}
		};
		window.opener.postMessage({ ph: 'presenter-link', v: 1, token }, '*', [port2]);
	}));
}

/** 구간 사이를 지나갈 때 실제 그린 첫 겹침을 기록한다. 이어 가기의 아래층과 실제 모핑에서만 생기는 제목 합성층을 가른다. */
async function layerOnNext(page: Page): Promise<string | null> {
	await page.evaluate(() => {
		const observer = new MutationObserver(() => {
			const stage = document.querySelector<HTMLElement>('.ph-stage:not([inert])');
			if (!stage?.style.zIndex) return;
			if (stage.style.zIndex === '2' && document.querySelectorAll('.ph-morph [data-morph-anchor="heading"][data-morph-side]').length !== 2) return;
			document.body.dataset.layer = stage.style.zIndex;
			observer.disconnect();
		});
		delete document.body.dataset.layer;
		observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'inert'] });
	});
	await page.keyboard.press('ArrowRight');
	await ready(page);
	return page.locator('body').getAttribute('data-layer');
}

for (const mode of ['inline', 'folder'] as const) {
	test.describe('구운 덱 ' + mode, () => {
		let work: Awaited<ReturnType<typeof tempDir>>;
		let demo: Exported;
		let pages: Exported;

		test.beforeAll(async () => {
			work = await tempDir('ph-baked-deck-');
			demo = await bake(work.dir, 'demo', mode);
			pages = await bake(work.dir, 'pages', mode);
		});

		test.afterAll(async () => {
			await work?.cleanup();
		});

		test('아홉 자리를 왕복하고 모핑과 이어 가기를 그리며 건너뛴 자리의 해시로 다시 열린다', async ({ page }) => {
			const check = await offline(page, demo);
			await expect(page).toHaveTitle('작은 규칙이 만드는 무늬');
			expect(await page.evaluate(() => window.__deck.stops())).toBe(9);
			const live = page.locator(LIVE);
			await expect(live.locator('.ph-theme')).toHaveAttribute('data-theme', 'default');
			await expect(live.locator('video')).toHaveJSProperty('error', null);
			const journey = [0, 1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5, 4, 3, 2, 1, 0];
			for (const [step, target] of journey.entries()) {
				if (step === 4 || step === 6) expect(await layerOnNext(page)).toBe(step === 4 ? '2' : '1');
				else if (step > 0) await page.keyboard.press(step < 9 ? 'ArrowRight' : 'ArrowLeft');
				await at(page, target);
				await expect(page.locator('.ph-morph')).toHaveCount(0);
				await expect(live.locator('h1, h2')).toHaveText(HEADINGS[target] ?? '');
				const pan = await live.locator('section').evaluate((section) => section.style.getPropertyValue('--scene-pan'));
				expect(pan === '' ? null : Number(pan)).toBe(PAN[target]);
			}
			await page.evaluate(() => window.__deck.seek(5));
			await at(page, 5);
			await expect.poll(() => live.locator('img').evaluate((image) => image instanceof HTMLImageElement && image.naturalWidth > 0)).toBe(true);
			const address = page.url();
			await page.reload();
			await at(page, 5);
			expect(page.url()).toBe(address);
			await expect(live.locator('h1, h2')).toHaveText(COLUMNS);
			check();
		});

		test('발표하는 동안 기기의 화면을 켜 둔다', async ({ page }) => {
			await recordWakes(page);
			const check = await offline(page, demo);
			await page.keyboard.press('ArrowRight');
			await at(page, 1);
			await expect.poll(() => wakes(page)).toEqual([true]);
			check();
		});

		if (mode === 'folder') {
			test('ZIP에서 HTML만 옮기면 영상의 빈자리를 발표자에게만 알린다', async ({ page, context }) => {
				const alone = pathToFileURL(join(work.dir, 'alone.html'));
				await copyFile(new URL(demo.url), alone);
				await context.setOffline(true);
				await page.goto(alone.href);
				await ready(page);
				await expect(page.locator(LIVE + ' [data-media-unread]')).toHaveCount(1);
				const presenter = await openView(page);
				const status = presenter.getByRole('status');
				// 첫 슬라이드의 영상은 마지막 멈춤점에서도 무대 오른쪽 밖에 있다.
				await at(page, 0, presenter);
				await expect(status).toBeEmpty();
				await page.evaluate(() => window.__deck.seek(3));
				await at(page, 3, presenter);
				await expect(status).toBeEmpty();
				await page.evaluate(() => window.__deck.seek(8));
				await at(page, 8, presenter);
				await expect(status).toContainText('4번 슬라이드', TIME);
				await expect(status).toContainText('청중에게는 빈자리로 보입니다.');
				await expect(page.locator('body')).not.toContainText('빈자리');
				await presenter.keyboard.press('2');
				await presenter.keyboard.press('Enter');
				await at(page, 4, presenter);
				await expect(status).toBeEmpty(TIME);
			});
		}

		test('두 창에서 F5는 발표 화면만 전체화면으로 만들고 새로고침하지 않는다', async ({ page }) => {
			const check = await offline(page, demo);
			const presenter = await openView(page);
			await checkPresentKeys(page, presenter);
			await at(page, 0, presenter);
			check();
		});

		for (const view of ['일반 보기', '전체 보기']) {
			test(`닫힌 발표 화면을 ${view}에서 다시 열면 같은 멈춤점에서 두 창이 함께 움직인다`, async ({ page, context, browserName }) => {
				test.skip(browserName === 'webkit', 'WebKit은 파일을 연 창이 닫힌 뒤에 그 창이 연 창에서 같은 파일을 새로 읽지 못하게 한다');
				const check = await offline(page, demo);
				await page.keyboard.press('ArrowRight');
				await at(page, 1);
				const presenter = await openView(page);
				await presenter.keyboard.press('PageDown');
				await at(page, 2, presenter);
				await page.close();
				const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
				await expect(again).toBeVisible({ timeout: 15_000 });
				if (view === '전체 보기') await presenter.keyboard.press('o');
				await expect(presenter.getByRole('region', { name: '전체 보기' })).toBeVisible({ visible: view === '전체 보기' });
				await expect(again).toHaveCount(1);
				const [stage] = await Promise.all([context.waitForEvent('page'), again.click()]);
				await stage.waitForFunction(() => window.__deck !== undefined);
				await at(stage, 2, presenter);
				await expect(again).toBeHidden();
				const focus = view === '전체 보기'
					? presenter.locator('.ph-overview-tile[aria-current="step"]')
					: presenter.getByRole('button', { name: '다음', exact: true });
				await expect(focus).toBeFocused();
				if (view === '일반 보기') {
					await presenter.reload();
					await at(stage, 2, presenter);
					await stage.reload();
					await at(stage, 2, presenter);
				}
				await presenter.keyboard.press('PageDown');
				await at(stage, 3, presenter);
				await stage.keyboard.press('ArrowRight');
				await at(stage, 4, presenter);
				if (view === '일반 보기') {
					await presenter.close();
					await stage.bringToFront();
					const other = await openView(stage);
					await at(stage, 4, other);
					await other.keyboard.press('PageDown');
					await at(stage, 5, other);
				}
				check();
			});
		}

		for (const view of ['장면 격자', '표시한 장면만']) {
			test(`${view}에서 창이 닫혀도 키보드로 다시 열면 시계와 선택한 장면, 메모가 이어진다`, async ({ page, context }) => {
				const check = await offline(page, demo);
				const presenter = await openView(page);
				await presenter.keyboard.press('r');
				const memo = presenter.getByRole('textbox', { name: '개인 메모' });
				await memo.fill('첫 장면에서 잠시 쉬기');
				await memo.press('Control+Enter');
				await expect(memo).toHaveCount(0);
				await presenter.keyboard.press('PageDown');
				await at(page, 1, presenter);
				await presenter.keyboard.press('o');
				const filter = presenter.getByRole('button', { name: '표시한 장면만' });
				const marks = view === '표시한 장면만';
				if (marks) await filter.click();
				else await presenter.keyboard.press('ArrowLeft');
				const selected = presenter.locator(marks ? '.ph-review-group[aria-pressed=true]' : '.ph-overview-tile[data-at="0"]');
				await expect(selected).toBeFocused();
				await expect.poll(() => seconds(presenter)).toBeGreaterThan(0);
				const before = await seconds(presenter);
				await page.close();
				const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
				await expect(again).toBeVisible({ timeout: 15_000 });
				await presenter.keyboard.press('Shift+Tab');
				await expect(again).toBeFocused();
				const [stage] = await Promise.all([context.waitForEvent('page'), presenter.keyboard.press('Enter')]);
				await stage.waitForFunction(() => window.__deck !== undefined);
				await at(stage, 1, presenter);
				await expect(again).toBeHidden();
				await expect(selected).toBeFocused();
				const resumed = await seconds(presenter);
				expect(resumed).toBeGreaterThanOrEqual(before);
				await expect.poll(() => seconds(presenter)).toBeGreaterThan(resumed);
				if (!marks) await filter.click();
				await expect(presenter.locator('.ph-review-entry .ph-mark-memo')).toHaveText('첫 장면에서 잠시 쉬기');
				check();
			});
		}

		test('팝업 차단 뒤 다시 열어 본 노트와 시계, 두 미리보기가 양쪽 입력과 창마다의 새로고침을 따른다', async ({ page }) => {
			// 라이브에서만 필요한 목록 요청과 구독 코드는 구운 두 형식 모두에 싣지 않는다.
			const html = await readFile(new URL(demo.url), 'utf8');
			expect(html.match(/EventSource|\/decks\.json/g)).toBeNull();
			const check = await offline(page, demo);
			await page.evaluate(() => {
				const open = window.open;
				window.open = () => {
					window.open = open;
					return null;
				};
			});
			await page.keyboard.press('p');
			await page.evaluate(() => window.__deck.seek(4));
			await at(page, 4);
			const presenter = await openView(page, true);
			await expect(presenter).toHaveTitle('발표자 보기 · 작은 규칙이 만드는 무늬');
			await at(page, 4, presenter);
			// 허브가 없는 파일에는 편집 주소도 요청을 받을 곳도 없다
			await expect(page.getByRole('button', { name: '발표자 보기' })).toHaveCount(1);
			await expect(page.getByRole('button', { name: '에이전트용 주소 복사' })).toHaveCount(0);
			await expect(page.getByRole('button', { name: '요청 남기기' })).toHaveCount(0);
			await expect(presenter.locator('.ph-presenter-notes-body')).toContainText('칸은 이웃만 본다');
			await preview(presenter, 'now', TITLE);
			await preview(presenter, 'next', COLUMNS);
			await presenter.keyboard.press('m');
			await presenter.keyboard.press('r');
			await presenter.getByRole('textbox', { name: '개인 메모' }).fill('오프라인에서 표시한 자리');
			await presenter.getByRole('button', { name: '저장', exact: true }).click();
			await page.keyboard.press('ArrowRight');
			await at(page, 5, presenter);
			await presenter.keyboard.press('ArrowRight');
			await at(page, 6, presenter);
			const clock = () => seconds(presenter);
			await expect.poll(clock).toBeGreaterThanOrEqual(4);
			const shown = await clock();
			const since = Date.now();
			await page.reload();
			await ready(page);
			// 이전 연결의 마지막 자리에 기대지 않고 새 문서에서 연 자리까지 받았는지 본다.
			await page.keyboard.press('ArrowLeft');
			await at(page, 5, presenter);
			// 파일로 연 문서도 다시 불러온 때가 아니라 처음 연 때부터 센다
			await expect.poll(async () => shown + (Date.now() - since) / 1000 - (await clock())).toBeLessThan(2);
			await presenter.reload();
			await at(page, 5, presenter);
			await preview(presenter, 'now', COLUMNS);
			await preview(presenter, 'next', BOARD);
			await expect(presenter.locator('.ph-presenter-stop[data-marked]')).toHaveAttribute('data-at', '4');
			await presenter.getByRole('button', { name: '기록 1개' }).click();
			await expect(presenter.getByRole('dialog')).toContainText('오프라인에서 표시한 자리');
			await presenter.keyboard.press('Escape');
			await presenter.keyboard.press('End');
			await at(page, 8, presenter);
			await expect(presenter.locator('.ph-presenter-next .ph-presenter-frame')).toHaveAttribute('data-state', 'end', TIME);
			// 구운 덱에는 정지 자리의 그림이 없다. 번호와 노트 첫 줄로 고른다
			await presenter.getByRole('button', { name: '전체 보기', exact: true }).click();
			const tile = presenter.getByRole('button', { name: /^슬라이드 2, / });
			await expect(tile.locator('.ph-overview-large')).toBeVisible();
			await expect(tile.locator('.ph-overview-note')).toContainText('칸은 이웃만 본다');
			await expect(presenter.locator('.ph-overview img')).toHaveCount(0);
			await tile.click();
			await at(page, 4, presenter);
			await preview(presenter, 'now', TITLE);
			// 파일로 연 덱의 iframe 은 다른 출처라 숨은 동안 그리지 않는다. 끝에서 되돌아온 「다음」 칸이 숨은 채로 남으면 옮기기가 끝나지 않는다
			await preview(presenter, 'next', COLUMNS);
			check();
		});

		test('늦게 연 창이 경과 시간을 잇고 두 창의 동시 입력은 각각 한 번, 중복 명령은 한 번만 실행한다', async ({ page }) => {
			const check = await offline(page, demo);
			await page.keyboard.press('ArrowRight');
			await at(page, 1);
			// 시계는 처음 넘긴 때부터 흐른다
			const since = await page.evaluate(() => performance.now());
			await page.waitForFunction((from) => performance.now() >= from + 1_000, since);
			const presenter = await openView(page);
			await at(page, 1, presenter);
			await expect(presenter.locator('.ph-presenter-clock')).not.toHaveText('00:00');
			await Promise.all([page.keyboard.press('ArrowRight'), presenter.keyboard.press('ArrowRight')]);
			await at(page, 3, presenter);
			await sendDuplicate(presenter);
			await at(page, 4, presenter);
			await preview(presenter, 'now', TITLE);
			await preview(presenter, 'next', COLUMNS);
			check();
		});

		test('한 발표의 두 발표자 창을 같은 파일의 다른 발표 세션과 섞지 않는다', async ({ page, context }) => {
			const check = await offline(page, demo);
			const one = await openView(page);
			const [two] = await Promise.all([
				page.waitForEvent('popup'),
				page.evaluate((url) => { window.open(url, 'second-presenter'); }, one.url())
			]);
			await at(page, 0, one, two);
			const other = await context.newPage();
			await other.goto(demo.url);
			await ready(other);
			const isolated = await openView(other);
			expect(one.url()).not.toBe(isolated.url());
			await one.keyboard.press('ArrowRight');
			await at(page, 1, one, two);
			await two.keyboard.press('ArrowRight');
			await at(page, 2, one, two);
			await isolated.keyboard.press('End');
			await at(other, 8, isolated);
			await at(page, 2, one, two);
			check();
		});

		test('pages 의 멈춤점 노트, 쪽 번호와 출처, 옆 매체를 독립 틀에서 읽고 다시 불러와도 청한 자리를 그린다', async ({ page }) => {
			const check = await offline(page, pages);
			await page.evaluate(() => window.__deck.seek(3));
			await at(page, 3);
			const presenter = await openView(page);
			await expect(presenter.locator('.ph-presenter-beat-note')).toContainText('칼럼의 첫 쪽에서');
			const now = presenter.frameLocator('.ph-presenter-now iframe').locator(LIVE);
			await expect(now.locator('.ph-page-number')).toHaveText('3', TIME);
			await expect(now.locator('.ph-page-source')).toContainText('M. Gardner');
			await expect.poll(() => now.locator('video').evaluate((v) => v instanceof HTMLVideoElement && v.videoWidth > 0)).toBe(true);
			await presenter.locator('.ph-presenter-stop[data-at="5"]').click();
			await at(page, 5, presenter);
			await preview(presenter, 'now', '한 줄 규칙 256개에 번호가 붙다');
			const [reloaded] = await Promise.all([
				presenter.waitForEvent('framenavigated', (frame) => frame.parentFrame() === presenter.mainFrame()),
				now.evaluate(() => { location.reload(); })
			]);
			await reloaded.waitForLoadState('load');
			await expect(now.locator('.ph-page-source')).toContainText('S. Wolfram', TIME);
			await expect.poll(() => now.locator('img').evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth > 0)).toBe(true);
			await expect(presenter.frameLocator('.ph-presenter-next iframe').locator(LIVE + ' .ph-page-number')).toHaveText('5');
			check();
		});
	});
}
