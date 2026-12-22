/** 실제 명령으로 구운 예제 둘을 허브와 네트워크 없이 발표한다. 모든 창과 두 캡처 틀의 요청을 함께 검사한다. */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';
import { themeCss, themeRoot } from '../helpers/theme.ts';

const LIVE = '.ph-stage:not([inert])';
const VIEW = 'main.ph-presenter';
const TIME = { timeout: 10_000 };
const BOARD = '작은 규칙이 무늬가 되기까지';
const TITLE = '규칙은 전체를 모른다';
const COLUMNS = '한 줄짜리 규칙, 끝없는 변화';
const HEADINGS = [BOARD, BOARD, BOARD, BOARD, TITLE, COLUMNS, BOARD, BOARD, BOARD];
const PAN = [0, 1, 2, 3, null, null, 3, 4, 5];

/** 한 번 구워 옮긴 파일의 주소와 그 문서가 읽을 수 있는 옆 파일 주소. */
type Exported = { url: string; files: Set<string> };

/** 다른 기기로 옮기듯 완성된 파일만 한글과 공백이 든 새 폴더에 푼다. */
async function bake(dir: string, id: string, mode: 'inline' | 'folder', content?: string): Promise<Exported> {
	const destination = join(dir, '발표 자료', id);
	const out = mode === 'folder' ? join(dir, id + '.zip') : join(destination, id + '.html');
	const args = [join(HUB, 'build/bake.js'), id, '--mode', mode, '--out', out];
	if (content) args.push('--content', content);
	await promisify(execFile)(process.execPath, args, {
		cwd: HUB, env: { ...process.env, HUB_CACHE_DIR: join(dir, 'cache') }
	});
	const files = new Set<string>();
	if (mode === 'inline') return { url: pathToFileURL(out).href, files };
	for (const [name, bytes] of Object.entries(unzipSync(await readFile(out)))) {
		if (name !== 'index.html' && !/^media\/[a-f0-9]{64}\.[a-z0-9]+$/.test(name)) throw new Error('예상하지 않은 ZIP 항목 ' + name);
		const file = join(destination, name);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, bytes, { flag: 'wx' });
		if (name !== 'index.html') files.add(pathToFileURL(file).href);
	}
	return { url: pathToFileURL(join(destination, 'index.html')).href, files };
}

/** 새 창과 미리보기까지 문서·옆 매체·내장 바이트 이외의 요청, 처리하지 못한 예외를 모은다. */
async function offline(page: Page, baked: Exported): Promise<() => void> {
	const context = page.context();
	await context.setOffline(true);
	const errors: string[] = [];
	const accessed = new Set<string>();
	context.on('weberror', (error) => errors.push(error.error().message));
	context.on('request', (request) => {
		const url = new URL(request.url());
		if (url.protocol === 'blob:' || url.protocol === 'data:') return;
		url.hash = '';
		if (baked.files.has(url.href)) accessed.add(url.href);
		else if (url.href !== baked.url) errors.push(url.href);
	});
	await page.goto(baked.url);
	await ready(page);
	return () => {
		expect(errors).toEqual([]);
		if (baked.files.size > 0) expect(accessed.size).toBeGreaterThan(0);
	};
}

/** 캡처 창구는 무대의 이동과 글꼴·매체가 준비된 뒤에 끝난다. */
const ready = (page: Page) => page.evaluate(() => window.__deck.ready());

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
		await expect(presenter.locator('.ph-presenter-place-now')).toHaveText(String(stop + 1), TIME);
		await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', String(stop));
	}
}

/** 사용자가 키를 누르거나 차단 뒤 단추를 누를 때에만 팝업이 열린다. */
async function openView(stage: Page, retry = false): Promise<Page> {
	const [presenter] = await Promise.all([
		stage.waitForEvent('popup'),
		retry ? stage.getByRole('button', { name: '발표자 보기 열기' }).click() : stage.keyboard.press('p')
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

/** 구간 사이를 지나갈 때 실제 그린 첫 겹침을 기록한다. 이어 가기의 아래층과 교차 전환의 위층을 가른다. */
async function layerOnNext(page: Page): Promise<string | null> {
	await page.evaluate(() => {
		const observer = new MutationObserver(() => {
			const stage = document.querySelector<HTMLElement>('.ph-stage:not([inert])');
			if (!stage?.style.zIndex) return;
			document.body.dataset.layer = stage.style.zIndex;
			observer.disconnect();
		});
		delete document.body.dataset.layer;
		observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style', 'inert'] });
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

		test('아홉 자리를 왕복하고 교차와 이어 가기를 그리며 건너뛴 자리의 해시로 다시 열린다', async ({ page }) => {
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
			await expect(presenter.locator('.ph-presenter-notes-body')).toContainText('칸은 이웃만 본다');
			await preview(presenter, 'now', TITLE);
			await preview(presenter, 'next', COLUMNS);
			await page.keyboard.press('ArrowRight');
			await at(page, 5, presenter);
			await presenter.keyboard.press('ArrowRight');
			await at(page, 6, presenter);
			await page.reload();
			await ready(page);
			// 이전 연결의 마지막 자리에 기대지 않고 새 문서에서 연 자리까지 받았는지 본다.
			await page.keyboard.press('ArrowLeft');
			await at(page, 5, presenter);
			await presenter.reload();
			await at(page, 5, presenter);
			await preview(presenter, 'now', COLUMNS);
			await preview(presenter, 'next', BOARD);
			await presenter.keyboard.press('End');
			await at(page, 8, presenter);
			await expect(presenter.locator('.ph-presenter-next .ph-presenter-frame')).toHaveAttribute('data-state', 'end', TIME);
			check();
		});

		test('늦게 연 창이 경과 시간을 잇고 두 창의 동시 입력은 각각 한 번, 중복 명령은 한 번만 실행한다', async ({ page }) => {
			const check = await offline(page, demo);
			await page.keyboard.press('ArrowRight');
			await at(page, 1);
			await page.waitForFunction(() => performance.now() >= 2_000);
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
