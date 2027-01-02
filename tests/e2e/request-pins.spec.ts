/** 편집 탭의 실제 무대, 요청 파일과 새 탭의 표시를 서로 대조한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { BASELINE_PLATFORM, BASELINE_SHOTS } from '../helpers/baseline.ts';
import { axe, readsOf } from '../helpers/hub-screen.ts';
import { outputPin, test } from '../helpers/request-pins.ts';
import { button, clipboard, loaded, tabTo } from '../helpers/library-e2e.ts';

test.use({ viewport: { width: 1440, height: 900 } });
// 라이브 저장 하나마다 허브가 바뀐 판을 빌드하고 모든 장면을 그려 본다.
test.describe.configure({ timeout: 180_000 });
if (process.env.PH_PIN_VIDEO) test.use({ video: { mode: 'on', size: { width: 1440, height: 900 } } });

const entry = (page: Page) => page.locator('[data-pin-entry]');
const surface = (page: Page) => page.locator('[data-pin-input]');
const field = (page: Page) => page.getByRole('textbox', { name: '요청 내용' });
const pin = (page: Page) => page.locator('[data-request-region]');
const demo = '/decks/demo/edit?segment=board-rules&beat=2';
const tall = '/decks/tall/edit?segment=shape&beat=0';
/** 새 허브의 첫 편집기는 세대를 짓고 무대를 올린 뒤에야 핀을 연다. 알림을 받거나 잠금을 다시 볼 때도 허브가 요청을 모두 읽어 답할 때까지 기다린다. */
const OPEN = { timeout: 45_000 };

/** 플레이어가 실제로 그린 면과 허브의 핀을 같은 창의 CSS 좌표로 읽는다. */
async function measure(page: Page) {
	return pin(page).evaluate((node) => {
		const frame = document.querySelector<HTMLIFrameElement>('[data-canvas-wrap] iframe');
		const stage = frame?.contentDocument?.querySelector('.ph-stage:not([inert])');
		if (!stage || !frame?.contentWindow) throw new Error('표시한 무대가 없다');
		const f = frame.getBoundingClientRect(), s = stage.getBoundingClientRect();
		const scaleX = f.width / frame.contentWindow.innerWidth, scaleY = f.height / frame.contentWindow.innerHeight;
		const { x, y, w, h } = (node as HTMLElement).dataset;
		return {
			logical: { x: Number(x), y: Number(y), w: Number(w), h: Number(h) },
			stage: { x: f.x + s.x * scaleX, y: f.y + s.y * scaleY, w: s.width * scaleX, h: s.height * scaleY },
			frame: f.toJSON(), shown: node.getBoundingClientRect().toJSON(), dpr: devicePixelRatio
		};
	});
}

/** 새로 그린 무대의 네 변과 핀을 비교한다. 파일의 논리 값은 그대로 비교한다. */
async function aligned(page: Page, height: number) {
	await expect(pin(page)).toBeVisible(OPEN);
	await expect.poll(async () => {
		const { stage, shown, logical } = await measure(page);
		return Math.max(
			Math.abs(shown.left - (stage.x + stage.w * logical.x / 1280)),
			Math.abs(shown.top - (stage.y + stage.h * logical.y / height)),
			Math.abs(shown.right - (stage.x + stage.w * (logical.x + logical.w) / 1280)),
			Math.abs(shown.bottom - (stage.y + stage.h * (logical.y + logical.h) / height))
		);
	}).toBeCloseTo(0, 1);
	const result = await measure(page);
	await test.info().attach('geometry', { body: JSON.stringify(result), contentType: 'application/json' });
	return result;
}

/** 쓰기 응답과 뒤따르는 화면 갱신을 별도로 확인한다. */
async function post(page: Page, status: number) {
	const response = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/requests');
	await page.keyboard.press('Control+Enter');
	const result = await response;
	await test.info().attach('post-' + status, { body: await result.body(), contentType: 'application/json' });
	expect(result.status()).toBe(status);
}

test('키보드로 고른 멈춤점의 영역을 저장하고 CLI 답과 새 탭에서 같은 자리를 확인한다', async ({ page, pins }) => {
	await page.goto(pins.url + demo);
	await expect(entry(page)).toBeEnabled(OPEN);
	await tabTo(page, entry(page));
	await page.keyboard.press('Enter');
	await expect(surface(page)).toBeFocused();
	const start = (await measure(page)).logical;
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Shift+ArrowUp');
	const region = { ...start, x: start.x + 8, h: start.h - 8 };
	expect((await aligned(page, 720)).logical).toEqual(region);
	await page.keyboard.press('Enter');
	await expect(field(page)).toBeFocused();
	const place = page.locator('[data-pin-target]');
	await expect(place).toHaveText('1번 「작은 규칙이 무늬가 되기까지」 · 40%에서 멈춘 장면 · 영역');
	const text = '가운데 두 칸을 같은 색으로 표시해 주세요.';
	await page.keyboard.insertText(text);
	await post(page, 201);
	await expect(page.locator('[data-pin-request]')).toContainText(text, OPEN);
	await expect(place).toHaveText('1번 「작은 규칙이 무늬가 되기까지」 · 40%에서 멈춘 장면 · 영역');
	const id = new URL(page.url()).searchParams.get('request');
	if (!id) throw new Error('저장된 요청의 주소가 없다');
	const file = 'decks/demo/requests/' + id + '.json';
	const saved = JSON.parse(await pins.file(file));
	expect(saved.target).toEqual({ segment: 'board-rules', beat: 0.4, region });
	expect(await pins.git('diff', '--name-only', 'HEAD^')).toBe(file);
	const second = await page.context().newPage();
	await second.goto(pins.url + '/decks/demo/edit?request=' + id);
	await expect(second.locator('[data-stop-grid="board-rules"] [data-stop="2"]')).toHaveAttribute('aria-pressed', 'true', OPEN);
	await expect(second.locator('[data-scrub]')).toHaveAttribute('data-value', '0.4');
	expect((await aligned(second, 720)).logical).toEqual(region);
	await second.locator('[data-stop-grid="board-rules"] [data-stop="1"]').click();
	await expect(pin(second)).toHaveCount(0);
	const reply = '두 칸의 색을 맞췄습니다.';
	await pins.reply('demo', id, reply);
	for (const tab of [page, second]) await expect(tab.locator('[data-pin-reply]')).toHaveText(reply, OPEN);
	await expect(second.locator('[data-scrub]')).toHaveAttribute('data-value', '0.2');
	await expect(pin(second)).toHaveCount(0);
	await button(second, '표시한 장면으로').click();
	expect((await aligned(second, 720)).logical).toEqual(region);
	expect(JSON.parse(await pins.file(file))).toEqual({ ...saved, status: 'done', reply });

	// 제목이 길면 제목만 줄고, 어느 자리인지 가리는 멈춤점과 영역은 다 보인다. 화면만 보므로 고친 제목은 저장하지 않는다.
	await second.route('**/api/decks/demo', (route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: {} }) : route.fallback());
	await second.getByRole('radio', { name: '내용', exact: true }).click();
	await expect(second.locator('[data-pin-request]')).not.toBeVisible();
	const title = second.getByRole('textbox', { name: '제목', exact: true });
	await title.fill('작은 규칙이 되풀이되어 '.repeat(8) + '무늬가 되기까지');
	await title.press('Enter');
	await second.getByRole('radio', { name: '요청', exact: true }).click();
	await expect(title).not.toBeVisible();
	const target = second.locator('[data-pin-target]');
	await expect(target).toContainText('무늬가 되기까지」 · 40%에서 멈춘 장면 · 영역');
	expect(await target.evaluate((node) => {
		const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), last = new Range();
		while (texts.nextNode()) if (texts.currentNode.textContent?.trim()) last.selectNodeContents(texts.currentNode);
		last.setStart(last.endContainer, last.endOffset - 2);
		const { right, bottom } = last.getBoundingClientRect(), box = node.getBoundingClientRect();
		return { text: last.toString(), inside: right <= box.right && bottom <= box.bottom };
	})).toEqual({ text: '영역', inside: true });
});

test('발표 화면에서 보던 멈춤점에 요청을 남기면 그 자리를 가리키는 파일이 되고, 편집기가 그 자리를 연다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=2');
	await page.evaluate(() => window.__deck.ready());
	const place = page.getByText('1번 슬라이드에 요청', { exact: true });
	await page.keyboard.press('r');
	await expect(place).toBeVisible();
	await expect(field(page)).toBeFocused();
	const text = '둘째 칸의 제목을 줄여 주세요.';
	await page.keyboard.insertText(text);
	// 넘긴 장은 빈 칸으로 열리고, 이어쓰기를 누르면 원래 멈춤점과 글이 함께 돌아온다
	await page.keyboard.press('Escape');
	await expect(field(page)).toBeHidden();
	await page.keyboard.press('End');
	await expect(page).toHaveURL(/&at=8$/);
	await page.evaluate(() => window.__deck.ready());
	await page.mouse.move(400, 300);
	await page.getByRole('button', { name: '요청 남기기' }).click();
	await expect(page.getByText('4번 슬라이드에 요청', { exact: true })).toBeVisible();
	await expect(field(page)).toHaveValue('');
	await button(page, '1번 초안 이어쓰기').click();
	await expect(page).toHaveURL(/&at=2$/);
	await expect(place).toBeVisible();
	await expect(field(page)).toHaveValue(text);
	// 마우스로 남기려면 단추 위를 지난다. 그때도 칸의 글이 모두 읽혀야 한다
	await button(page, '남기기').hover();
	expect(await axe(page, '.ph-request')).toEqual([]);
	await post(page, 201);
	// 탭이 열려 있는 동안에는 목록이 말하고, 닫으면 알림이 말한다
	await expect(field(page)).toHaveValue('');
	await page.keyboard.press('Escape');
	await expect(page.getByText('1번 슬라이드에 요청을 남겼습니다', { exact: true })).toBeVisible();
	await expect(field(page)).toBeHidden();
	await expect(page).toHaveURL(/&at=2$/);
	const file = await pins.git('diff', '--name-only', 'HEAD^');
	expect(file).toMatch(/^decks\/demo\/requests\/[0-9a-f-]+\.json$/);
	expect(JSON.parse(await pins.file(file))).toMatchObject({ status: 'open', target: { segment: 'board-rules', beat: 0.4 }, text });
	// 초점이 문서로 돌아와 키가 덱을 넘긴다
	await page.keyboard.press('Home');
	await expect(page).toHaveURL(/&at=0$/);
	const editor = await page.context().newPage();
	await editor.goto(pins.url + '/decks/demo/edit?request=' + file.slice(file.lastIndexOf('/') + 1, -'.json'.length));
	await expect(editor.locator('[data-stop-grid="board-rules"] [data-stop="2"]')).toHaveAttribute('aria-pressed', 'true', OPEN);
	await expect(editor.locator('[data-pin-request]')).toContainText(text, OPEN);
});

test('취소한 끌기와 버린 초안은 편집 이력과 Git을 그대로 둔다', async ({ page, pins }) => {
	const head = await pins.git('rev-parse', 'HEAD');
	const writes: string[] = [];
	page.on('request', (request) => {
		if (['PUT', 'POST', 'DELETE'].includes(request.method())) writes.push(request.url());
	});
	await page.goto(pins.url + tall);
	const grid = button(page, '격자 맞춤');
	const interact = button(page, '직접 조작');
	await expect(grid).toBeEnabled(OPEN);
	await interact.click();
	await expect(entry(page)).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(interact).toBeFocused();
	await page.getByRole('application', { name: '편집 화면' }).focus();
	await page.keyboard.press('Enter');
	const chosen = page.frameLocator('[data-canvas-wrap] iframe').locator('[data-layout-selection]');
	await expect(chosen).toBeVisible();
	const box = await chosen.boundingBox();
	if (!box) throw new Error('자유 배치의 상자가 없다');
	const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 32, y + 24, { steps: 4 });
	await expect(entry(page)).toBeDisabled();
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await entry(page).click();
	await expect(surface(page)).toBeFocused();
	await expect(interact).toBeDisabled();
	await expect(chosen).toHaveCount(0);
	await expect(page.locator('[data-slot="free-layout-tools"] button').first()).toBeDisabled();
	const before = (await aligned(page, 800)).logical;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 80, y + 45, { steps: 5 });
	expect((await measure(page)).logical).not.toEqual(before);
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect(surface(page)).toBeFocused();
	expect((await measure(page)).logical).toEqual(before);
	await page.keyboard.press('Enter');
	await expect(field(page)).toBeFocused();
	const draft = '표시한 영역의 색을 바꿀까요?';
	await page.keyboard.insertText(draft);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue(draft);
	await page.keyboard.press('Escape');
	await tabTo(page, button(page, '버리기'));
	await page.keyboard.press('Enter');
	await expect(entry(page)).toBeFocused();
	await expect(grid).toBeEnabled();
	await expect(pin(page)).toHaveCount(0);
	await expect(button(page, '되돌리기')).toBeDisabled();
	expect(writes).toEqual([]);
	expect(await pins.git('status', '--porcelain')).toBe('');
	expect(await pins.git('rev-parse', 'HEAD')).toBe(head);
});

test.describe('16:10과 기기 배율 2', () => {
	test.use({ deviceScaleFactor: 2 });

	test('여백에서 시작하면 무시하고 모서리까지 끈 소수 영역을 도착 화면에 보존한다', async ({ page, pins }) => {
		await page.goto(pins.url + tall);
		await entry(page).click();
		await expect(surface(page)).toBeFocused();
		const wrap = page.locator('[data-canvas-wrap]');
		const original = await wrap.evaluate((node) => node.style.aspectRatio);
		const start = await aligned(page, 800);
		expect(start.dpr).toBe(2);
		// 기본 편집 칸은 덱 비율을 따른다. 바깥 칸만 늘려 양 축의 빈 띠에서 누르는 경우를 만든다.
		for (const axis of ['x', 'y'] as const) {
			await wrap.evaluate((node, ratio) => node.style.aspectRatio = ratio, axis === 'x' ? '3 / 1' : '1 / 1');
			await expect.poll(async () => {
				const { stage, frame } = await measure(page);
				return stage[axis] - frame[axis];
			}).toBeGreaterThan(0);
			const { frame, stage } = await aligned(page, 800);
			const x = axis === 'x' ? (frame.x + stage.x) / 2 : frame.x + frame.width / 2;
			const y = axis === 'y' ? (frame.y + stage.y) / 2 : frame.y + frame.height / 2;
			await page.mouse.click(x, y);
			expect((await measure(page)).logical).toEqual(start.logical);
			await expect(surface(page)).toBeFocused();
			await page.keyboard.press('ArrowRight');
			expect((await measure(page)).logical.x).toBe(start.logical.x + 8);
			await page.keyboard.press('ArrowLeft');
		}
		await wrap.evaluate((node, ratio) => node.style.aspectRatio = ratio, original);
		await expect.poll(async () => (await measure(page)).stage).toEqual(start.stage);
		const { stage } = await aligned(page, 800);
		const x = Math.round(stage.x + stage.w * 0.88), y = Math.round(stage.y + stage.h * 0.83);
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(stage.x - 8, stage.y - 8, { steps: 8 });
		await page.mouse.up();
		await expect(field(page)).toBeFocused();
		const drawn = await aligned(page, 800);
		expect(drawn.logical.x).toBe(0);
		expect(drawn.logical.y).toBe(0);
		expect(drawn.shown.right).toBeCloseTo(x, 1);
		expect(drawn.shown.bottom).toBeCloseTo(y, 1);
		await button(page, '영역 조정').click();
		await expect(surface(page)).toBeFocused();
		await page.mouse.move(Math.round(stage.x + 40), Math.round(stage.y + 40));
		await page.mouse.down();
		await page.mouse.move(stage.x + stage.w + 8, stage.y + stage.h + 8, { steps: 6 });
		await page.mouse.up();
		await expect(field(page)).toBeFocused();
		const { logical } = await aligned(page, 800);
		expect(logical.x + logical.w).toBe(1280);
		expect(logical.y + logical.h).toBe(800);
		expect(Object.values(logical).some((value) => !Number.isInteger(value))).toBe(true);
		const draft = '그림의 오른쪽 아래를 더 분명하게 해 주세요.';
		await field(page).fill(draft);
		for (const viewport of [{ width: 1100, height: 800 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
			await page.setViewportSize(viewport);
			const resized = await aligned(page, 800);
			expect(resized.frame.width).not.toBe(start.frame.width);
			expect(resized.logical).toEqual(logical);
			await expect(field(page)).toHaveValue(draft);
			expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
		}
		await field(page).focus();
		await post(page, 201);
		await expect(page.locator('[data-pin-request]')).toContainText(draft);
		const id = new URL(page.url()).searchParams.get('request');
		const saved = JSON.parse(await pins.file('decks/tall/requests/' + id + '.json'));
		expect(saved.target).toEqual({ segment: 'shape', region: logical });
		const second = await page.context().newPage();
		await second.goto(pins.url + '/decks/tall/edit?request=' + id);
		expect((await aligned(second, 800)).logical).toEqual(logical);
	});
});

test('실제 저장 거절 후 글과 영역을 그대로 두고 수정한 요청 한 건만 쓴다', async ({ page, pins }) => {
	const head = await pins.git('rev-parse', 'HEAD');
	await page.goto(pins.url + demo);
	await entry(page).click();
	await expect(surface(page)).toBeFocused();
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Enter');
	const { logical } = await aligned(page, 720);
	const large = '영역의 무늬를 설명해 주세요.\n'.repeat(1800);
	await field(page).fill(large);
	await post(page, 413);
	await expect(page.locator('[data-pin-error]')).toBeVisible();
	await expect(field(page)).toBeFocused();
	expect((await field(page).inputValue()) === large).toBe(true);
	expect((await aligned(page, 720)).logical).toEqual(logical);
	expect(await pins.git('rev-parse', 'HEAD')).toBe(head);
	expect(await pins.git('status', '--porcelain')).toBe('');
	const short = '영역의 무늬를 설명해 주세요.';
	await field(page).fill(short);
	await post(page, 201);
	await expect(page.locator('[data-pin-request]')).toContainText(short);
	expect((await aligned(page, 720)).logical).toEqual(logical);
	expect(await pins.git('rev-parse', 'HEAD^')).toBe(head);
});

test('덱 저장을 기다리던 요청은 목록 조회가 실패해도 기다렸다 보내고, 덱 저장이 실패하면 보내지 않았다고 알린다', async ({ page, pins }) => {
	const saves: PromiseWithResolvers<number>[] = [Promise.withResolvers(), Promise.withResolvers()];
	let saving = 0;
	const posts: string[] = [];
	page.on('request', (request) => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
	// 저장 응답을 시험이 정할 때까지 미뤄, 요청이 덱 저장을 기다리는 동안을 만든다.
	await page.route('**/api/decks/demo', async (route) => {
		if (route.request().method() !== 'PUT') return route.fallback();
		const status = await saves[saving++].promise;
		return status === 204 ? route.continue() : route.fulfill({ status, json: {} });
	});
	const composer = page.locator('[data-pin-composer]');
	const status = composer.getByRole('status');
	const waiting = '덱 저장을 기다리는 중입니다.';
	try {
		await page.goto(pins.url + demo);
		await expect(entry(page)).toBeEnabled(OPEN);
		await page.getByRole('radio', { name: '노트', exact: true }).click();
		const notes = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
		await notes.fill('규칙을 먼저 읽고 표를 설명한다.');
		await notes.blur();
		await expect.poll(() => saving).toBe(1);
		await entry(page).click();
		await page.keyboard.press('Enter');
		const text = '가운데 칸을 진하게 표시해 주세요.';
		await field(page).fill(text);
		await button(page, '남기기').click();
		await expect(status).toHaveText(waiting);

		// 다른 덱의 요청 알림으로 읽은 목록이 한 번 실패한다.
		await page.route('**/api/requests', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
		const other = await page.request.post(pins.url + '/api/requests', {
			headers: { Origin: pins.url }, data: { deck: 'pages', target: { segment: 'cover' }, text: '표지의 여백을 줄여 주세요.' }
		});
		expect(other.status()).toBe(201);
		await expect(status).toHaveText('요청 목록을 다시 불러오는 중입니다.', OPEN);
		await expect(status).toHaveText(waiting, OPEN);

		saves[0].resolve(500);
		await expect(status).toContainText('저장 결과를 확인하지 못했습니다.', OPEN);
		await page.locator('[data-save-banner]').getByRole('button', { name: '다시 시도', exact: true }).click();
		await expect.poll(() => saving).toBe(2);
		await expect(status).toHaveText('요청을 보내지 않았습니다. 다시 시도해 주세요.');
		await expect(field(page)).toHaveValue(text);
		await button(composer, '다시 시도').click();
		await expect(status).toHaveText(waiting);
		expect(posts).toEqual([]);

		saves[1].resolve(204);
		await expect(page.locator('[data-pin-request]')).toContainText(text, { timeout: 90_000 });
		expect(posts).toEqual(['/api/requests']);
	} finally {
		for (const save of saves) save.resolve(500);
	}
});

test('외부 변경을 되돌리면 새로고침 없이 영역을 고르고, 조정을 취소하면 쓰던 글과 앞의 영역으로 돌아간다', async ({ page, pins }) => {
	const outside = join(pins.root, 'decks/pages/deck.json');
	const original = await readFile(outside, 'utf8');
	const held = '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.';
	const read = readsOf(page, '/api/requests');
	await writeFile(outside, original + '\n');
	await page.goto(pins.url + demo);
	await expect(entry(page)).toHaveAttribute('title', held, OPEN);
	await expect(entry(page)).toBeDisabled();
	// 되돌린 직후의 조회가 한 번 실패해도 잠금이 풀렸는지 계속 본다.
	await page.route('**/api/requests', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
	await read();
	await writeFile(outside, original);
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
	await expect(surface(page)).toBeFocused();
	await page.keyboard.press('Enter');
	const text = '가운데 칸의 색을 맞춰 주세요.';
	await field(page).fill(text);
	await button(page, '영역 조정').click();
	await expect(surface(page)).toBeFocused();
	const { logical } = await measure(page);
	await page.keyboard.press('ArrowRight');
	await expect(pin(page)).toHaveAttribute('data-x', String(logical.x + 8));
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue(text);
	expect((await measure(page)).logical).toEqual(logical);
	await button(page, '영역 조정').click();
	await expect(surface(page)).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Enter');
	await expect(field(page)).toBeFocused();
	expect((await measure(page)).logical.x).toBe(logical.x + 8);
	// 글을 쓰는 중에는 버릴지 묻는다. 그만두면 글이 남는다.
	await page.keyboard.press('Escape');
	await button(page, '계속 작성').click();
	await expect(field(page)).toBeFocused();

	await writeFile(outside, original + '\n');
	await expect(page.locator('[data-pin-error]')).toHaveText(held, OPEN);
	await expect(button(page, '남기기')).toBeDisabled();
	await expect(field(page)).toHaveValue(text);
	await writeFile(outside, original);
	await expect(button(page, '남기기')).toBeEnabled(OPEN);
	await field(page).focus();
	await post(page, 201);
	await expect(page.locator('[data-pin-request]')).toContainText(text, OPEN);
});

test('편집기에 보이는 요청·답·핀은 발표와 캡처 문서, 오프라인 HTML에 들어가지 않는다', async ({ page, pins }) => {
	const { id, text, reply } = outputPin;
	await page.goto(pins.url + '/decks/pages/edit?request=' + id);
	await expect(page.locator('[data-pin-request]')).toContainText(text, OPEN);
	await expect(page.locator('[data-pin-reply]')).toHaveText(reply);
	await expect(page.locator('[data-pin-request]')).toContainText('완료 상태의 요청은 삭제할 수 없습니다.');
	await expect(button(page, '요청 삭제')).toHaveCount(0);
	await expect(pin(page)).toBeVisible(OPEN);
	const player = await page.context().newPage();
	const reads: string[] = [];
	player.on('request', (request) => {
		if (new URL(request.url()).pathname.includes('/requests')) reads.push(request.url());
	});
	const markers = [id, text, reply, 'data-request-region', 'data-pin-request'];
	for (const mode of ['present', 'capture', 'inline']) {
		const baked = mode === 'inline' ? await pins.bake('pages') : null;
		if (baked) await player.context().setOffline(true);
		const response = await player.goto(baked?.href ?? pins.url + '/decks/pages/' + mode);
		if (!baked) expect(response?.status()).toBe(200);
		const source = baked ? await readFile(baked, 'utf8') : await response?.text();
		if (!source) throw new Error(mode + ' 원문이 없다');
		await player.evaluate(() => window.__deck.ready());
		await expect(player.locator('.ph-stage:not([inert])')).toContainText('세포 자동자를 알린 세 편의 글');
		const html = await player.content();
		expect(markers.filter((value) => source.includes(value) || html.includes(value)), mode).toEqual([]);
	}
	expect(reads).toEqual([]);
});

/** 허브 관문과 같은 범위로 검사한다. 플레이어의 장면은 별도 문서이고 허브의 덮개·입력과 iframe 요소는 검사한다. */
async function audit(page: Page, name: string) {
	const violations = await axe(page);
	await test.info().attach('axe-' + name, { body: JSON.stringify(violations), contentType: 'application/json' });
	const errors = violations.filter((item) => item.impact === 'critical' || item.impact === 'serious');
	expect.soft(errors.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]), name).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe(colorScheme, () => {
		test.use({ colorScheme });
		test('핀 메뉴, 선택, 입력, 버리기와 명령 팔레트의 접근성과 초점', async ({ page, pins }) => {
			await page.goto(pins.url + demo);
			await expect(entry(page)).toBeEnabled(OPEN);
			await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
			await audit(page, 'editor');
			await page.keyboard.press('ControlOrMeta+k');
			await expect(page.getByRole('dialog', { name: '명령 팔레트' })).toBeVisible();
			await audit(page, 'palette');
			await page.keyboard.press('Escape');
			await expect(page.getByRole('dialog')).toHaveCount(0);
			const menu = button(page, '요청 남기기');
			await tabTo(page, menu);
			await page.keyboard.press('Enter');
			await expect(page.getByRole('menuitem')).toHaveText(['이 장면 요청', '슬라이드 요청', '컴포넌트 요청']);
			await audit(page, 'menu');
			await page.keyboard.press('Escape');
			await expect(menu).toBeFocused();
			await tabTo(page, entry(page), 1, true);
			await page.keyboard.press('Enter');
			await expect(surface(page)).toBeFocused();
			await audit(page, 'select');
			await page.keyboard.press('Enter');
			await expect(field(page)).toBeFocused();
			await page.keyboard.insertText('그림에 설명을 더해 주세요.');
			await audit(page, 'draft');
			await page.keyboard.press('Escape');
			await expect(page.getByRole('dialog', { name: '작성한 요청을 버릴까요?' })).toBeVisible();
			await audit(page, 'discard');
			await page.keyboard.press('Escape');
			await expect(field(page)).toBeFocused();
		});
	});
}

test('허브 화면 기준 이미지 /decks/tall/edit 핀 작성 · 1440 밝게·어둡게, 1100, 1920', async ({ browser, pins }, info) => {
	for (const { name, viewport, colorScheme } of BASELINE_SHOTS) {
		await test.step('pin-' + name, async () => {
			const context = await browser.newContext({ viewport, colorScheme });
			try {
				const page = await context.newPage();
				await page.goto(pins.url + tall);
				await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
				await entry(page).click();
				await expect(surface(page)).toBeFocused();
				await page.keyboard.press('Enter');
				await field(page).fill('이 자리에 도형의 이름을 적어 주세요.');
				await aligned(page, 800);
				await loaded(page.locator('[data-editor-list] [data-picture="drawn"] img'));
				// 머리줄의 정리 기록은 본문을 보인 뒤에 따로 묻는다
				await expect(button(page, '정리 기록')).toBeVisible({ timeout: 45_000 });
				for (const frame of page.frames()) await frame.evaluate(() => document.fonts.ready.then(() => undefined));
				// 기준 이미지는 그 이미지를 만든 플랫폼에서만 견준다
				if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
				await expect(page).toHaveScreenshot(`pin-${name}.png`, { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001 });
			} finally {
				await context.close();
			}
		});
	}
});

test('편집기에서 열린 요청을 삭제하고 되돌려 같은 요청으로 이동한다', async ({ page, pins }) => {
	await page.goto(pins.url + demo);
	await expect(entry(page)).toBeEnabled(OPEN);
	await page.locator('[data-pin-menu]').click();
	await page.getByRole('menuitem', { name: '슬라이드 요청', exact: true }).click();
	const text = '표의 눈금을 크게 해 주세요.';
	await field(page).fill(text);
	await post(page, 201);
	const selected = page.locator('[data-pin-request]');
	await expect(selected).toContainText(text, OPEN);
	const id = new URL(page.url()).searchParams.get('request');
	if (!id) throw new Error('저장된 요청의 주소가 없다');
	const file = 'decks/demo/requests/' + id + '.json';
	const raw = await pins.file(file);
	const manage = selected.getByRole('link', { name: '요청 관리' });
	await expect(manage).toHaveAttribute('href', '/requests?request=' + id + '&deck=demo');
	await button(selected, '요청 삭제').click();
	await expect(selected).toHaveCount(0);
	await expect(page).toHaveURL((url) => !url.searchParams.has('request'));
	const toast = page.locator('[data-sonner-toast]').filter({ hasText: '요청을 삭제했습니다.' });
	await expect(toast).toBeVisible(OPEN);
	expect((await pins.git('diff', '--name-status', 'HEAD^', 'HEAD')).trim()).toBe('D\t' + file);
	await toast.getByRole('button', { name: '되돌리기' }).click();
	await expect(page.getByText('요청을 되돌렸습니다.', { exact: false })).toBeVisible(OPEN);
	expect(await pins.file(file)).toBe(raw);
	await page.locator('[data-pin-menu]').click();
	await page.getByRole('menuitem').filter({ hasText: text }).click();
	await expect(selected).toHaveAttribute('data-pin-request', id);
	await manage.click();
	await expect(page.locator('[data-request-text]')).toHaveText(text, OPEN);
});

test.describe('긴 제목의 요청 목록', () => {
	const title = 'A Catalog-Driven Thermodynamic Modeling Framework for Heat Pumps and Application to Building Energy Co-Simulation';
	test.use({ own: { async fill(root: string) {
		const file = join(root, 'decks/pages/deck.json');
		const deck = JSON.parse(await readFile(file, 'utf8'));
		deck.segments[0].props.title = title;
		await writeFile(file, JSON.stringify(deck));
	} } });
	test('제목이 길어도 요청 카드의 양쪽 테두리와 본문이 패널 안에 남는다', async ({ page, pins }) => {
		await page.goto(pins.url + '/decks/pages/edit');
		const panel = page.locator('[data-inspector]');
		await panel.getByRole('radio', { name: '요청', exact: true }).click({ timeout: OPEN.timeout });
		const card = panel.getByRole('button').filter({ hasText: outputPin.text });
		await expect(card).toContainText(title, OPEN);
		for (const width of [1125, 768, 360]) {
			await page.setViewportSize({ width, height: 900 });
			await expect.poll(() => card.evaluate((node) => {
				const box = node.getBoundingClientRect();
				const bounds = node.closest('[data-inspector]')?.getBoundingClientRect();
				return !!bounds && box.width > 0 && box.left >= bounds.left && box.right <= bounds.right && node.scrollWidth <= node.clientWidth;
			})).toBe(true);
		}
	});
});

/** 덮개를 통해 사용자처럼 누르기 위해 실제로 그려진 요소의 창 좌표를 잰다. */
async function clickInEditor(page: Page, selector: string, touch = false) {
	const drawn = page.frameLocator('[data-canvas-wrap] iframe').locator('.ph-stage:not([inert]) ' + selector);
	await expect(drawn).toBeVisible(OPEN);
	const box = await drawn.boundingBox();
	if (!box) throw new Error('그림이 보이지 않습니다.');
	const x = box.x + box.width / 2, y = box.y + box.height / 2;
	if (touch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

test('파일로 고치는 실험에서 물체를 가리켜 새 요청과 관련 요청을 남기되 기존 요청의 상태를 바꾸거나 삭제할 수 없다', async ({ page, pins }) => {
	await pins.cli(pins.root, 'try', 'chart');
	const work = join(pins.root + '.workspaces', 'chart');
	await page.goto(pins.url + '/w/chart/decks/pages/edit?segment=density');
	const start = page.locator('[data-pin-point]');
	await expect(start).toBeEnabled(OPEN);
	await start.click();
	const picture = page.locator('[data-picture-input]');
	await expect(picture).toBeVisible(OPEN);
	await clickInEditor(page, '[data-object-from="/values/0/1"]');
	await expect(field(page)).toHaveValue('①', OPEN);
	const text = '①의 값을 표시해 주세요.';
	await field(page).fill(text);
	const submit = button(page.locator('[data-pin-composer]'), '남기기');
	await expect(submit).toBeEnabled();
	await submit.click();
	const selected = page.locator('[data-pin-request]');
	await expect(selected).toContainText(text, OPEN);
	await expect(button(selected, '요청 삭제')).toBeDisabled();
	const id = new URL(page.url()).searchParams.get('request');
	if (!id) throw new Error('저장된 요청의 주소가 없다');
	const file = 'decks/pages/requests/' + id + '.json';
	const original = await readFile(join(work, file), 'utf8');
	expect(JSON.parse(original)).toMatchObject({
		text, status: 'open', target: { segment: 'density', marks: [{ n: 1, object: { from: '/values/0/1' } }] }
	});

	await selected.getByRole('link', { name: '요청 관리' }).click();
	const detail = page.locator('[data-request-detail]');
	await expect(detail.locator('[data-request-text]')).toHaveText(text, OPEN);
	await expect(button(detail, '상태 변경')).toHaveCount(0);
	await expect(button(detail, '요청 삭제')).toHaveCount(0);
	await detail.getByRole('link', { name: '가리켜 적기' }).click();
	await expect(picture).toBeVisible(OPEN);
	await clickInEditor(page, '[data-object-from="/values/0/2"]');
	await expect(field(page)).toHaveValue('①', OPEN);
	await field(page).fill('①에도 값을 표시해 주세요.');
	await submit.click();
	await expect(selected).toContainText('[관련 요청] ' + file, OPEN);
	const next = new URL(page.url()).searchParams.get('request');
	expect(JSON.parse(await readFile(join(work, 'decks/pages/requests/' + next + '.json'), 'utf8'))).toMatchObject({
		status: 'open', target: { segment: 'density', marks: [{ n: 1, object: { from: '/values/0/2' } }] }
	});
	expect(await readFile(join(work, file), 'utf8')).toBe(original);
});

test('편집기 다중 선택은 같은 값의 점 둘과 드래그 영역을 구분하고 글·파일·상세·다시 연 위치를 맞춘다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/pages/edit?segment=density');
	const start = page.locator('[data-pin-point]');
	const picker = page.locator('[data-picture-input]');
	await expect(start).toBeEnabled(OPEN);
	await start.press('Shift+r');
	await expect(picker).toHaveCount(0);
	await start.press('r');
	await expect(field(page)).toBeFocused();
	await field(page).press('Escape');
	await expect(start).toBeFocused();
	await start.click();
	await expect(picker).toBeVisible(OPEN);
	await clickInEditor(page, '[data-object-from="/values/0/1"]');
	await expect(field(page)).toHaveValue('①', OPEN);
	await clickInEditor(page, '[data-object-from="/values/0/2"]');
	await expect(field(page)).toHaveValue('①②', OPEN);
	const box = await picker.boundingBox();
	if (!box) throw new Error('가리킬 그림이 없습니다.');
	await page.mouse.move(box.x + 10, box.y + 10);
	await page.mouse.down();
	await page.mouse.move(box.x + 80, box.y + 60);
	await page.mouse.up();
	await expect(field(page)).toHaveValue('①②③');
	await expect(page.locator('[data-pin-mark="3"]')).toContainText('영역만 표시');
	await button(page, '③ 삭제').click();
	await expect(field(page)).toHaveValue('①②');
	await expect(page.locator('[data-picture-mark]')).toHaveCount(2);
	await button(page, '① 세부 정보').press('Enter');
	await expect(page.locator('[data-pin-details="1"]')).toBeVisible();
	await expect(page.locator('[data-pin-details="2"]')).toBeHidden();
	await expect(page.locator('[data-picture-mark]')).toHaveCount(2);
	await button(page, '① 세부 정보').press('Space');
	await expect(page.locator('[data-pin-details="1"]')).toBeHidden();
	const text = '①과 ②의 눈금을 구분해 주세요.';
	await field(page).fill(text);
	const replace = button(page, '② 다시 고르기');
	await replace.press('Enter');
	await expect(button(page, '② 고르기 취소')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(start).toBeFocused();
	await expect(start).toHaveText('가리키기 취소');
	await expect(page.locator('[data-picture-mark]')).toHaveCount(2);
	await expect(field(page)).toHaveValue(text);
	await replace.click();
	await button(page, '① 규칙 30 · 20세대 · 52.7').click();
	await expect(start).toHaveText('가리키기 취소');
	await expect(page.locator('[data-picture-mark]')).toHaveAttribute('data-picture-mark', '1');
	await field(page).dispatchEvent('compositionstart');
	await field(page).press('Control+Enter');
	await expect(field(page)).toHaveValue(text);
	await field(page).dispatchEvent('compositionend');
	await post(page, 201);
	await expect(page.locator('[data-pin-request]')).toContainText(text, OPEN);
	const id = new URL(page.url()).searchParams.get('request');
	const raw = await pins.file('decks/pages/requests/' + id + '.json');
	expect(JSON.parse(raw)).toMatchObject({ text, target: { segment: 'density', marks: [1, 2].map((n) => ({
		n, object: { from: '/values/0/' + n, data: { 계열: '규칙 30', 범주: n * 20 + '세대', 값: '52.7' } }
	})) } });
	await page.getByRole('link', { name: '요청 관리' }).click();
	const detail = page.locator('[data-request-detail]');
	await expect(detail.locator('[data-request-text]')).toHaveText(text, OPEN);
	await expect(detail.locator('[data-detail-heading]')).not.toContainText('①');
	const first = detail.getByRole('link', { name: '① 규칙 30 · 20세대 · 52.7' });
	const second = detail.getByRole('link', { name: '② 규칙 30 · 40세대 · 52.7' });
	await expect(first).toBeVisible();
	await expect(second).toBeVisible();
	const data1 = detail.locator('[data-pin-details="1"]');
	const data2 = detail.locator('[data-pin-details="2"]');
	await expect(data1).toBeHidden();
	await expect(data2).toBeHidden();
	await button(page, '① 세부 정보').press('Enter');
	await expect(data1).toBeVisible();
	await expect(data1).toContainText('props/values/0/1');
	await expect(data1).toContainText('chart/Scene.svelte');
	await expect(data2).toBeHidden();
	await button(page, '② 세부 정보').click();
	await expect(data1).toBeVisible();
	await expect(data2).toBeVisible();
	await expect(data2).toContainText('props/values/0/2');
	await button(page, '① 세부 정보').click();
	await expect(data1).toBeHidden();
	await expect(data2).toBeVisible();
	await second.click();
	await expect(button(page, '② 규칙 30 · 40세대 · 52.7')).toHaveAttribute('aria-pressed', 'true', OPEN);
	await expect(page.locator('[data-pin-details="2"]')).toBeHidden();
	await expect(page.locator('[data-pin-number="2"]')).toBeVisible(OPEN);
	await expect(page.locator('[data-canvas-wrap] iframe')).toHaveAttribute('data-drawn-segment', 'density');
});

test('편집기 다중 선택은 이미 고른 제목에서 시작하고 다른 대상을 새 글로 남겨도 원래 답과 대상을 유지한다', async ({ page, pins }) => {
	const file = 'decks/pages/requests/' + outputPin.id + '.json';
	const original = await pins.file(file);
	await page.goto(pins.url + '/decks/pages/edit?segment=cover');
	await expect(page.locator('[data-pin-point]')).toBeEnabled(OPEN);
	await clickInEditor(page, 'h1');
	await button(page, '이 요소에 요청').click();
	await expect(field(page)).toHaveValue('①');
	await expect(page.locator('[data-pin-mark="1"]')).toContainText('세포 자동자를 알린 세 편의 글');
	await expect(page.locator('[data-element-box]')).toHaveCount(0);
	await field(page).press('Escape');
	await button(page, '버리기').click();
	await expect(page.locator('[data-picture-input]')).toHaveCount(0);
	await page.goto(pins.url + '/requests?request=' + outputPin.id + '&deck=pages');
	await expect(page.locator('[data-request-point]')).toBeVisible(OPEN);
	await button(page, '다시 열기').click({ timeout: OPEN.timeout });
	await expect(page.locator('[data-request-point]')).toBeHidden();
	await page.getByRole('link', { name: '다른 대상에 새 요청 남기기' }).click();
	await expect(page.locator('[data-picture-input]')).toBeVisible(OPEN);
	await clickInEditor(page, 'h1');
	await expect(field(page)).toHaveValue('①');
	await field(page).fill('①을 한 줄로 줄여 주세요.');
	await post(page, 201);
	await expect(page.locator('[data-pin-request]')).toContainText('[관련 요청] ' + file, OPEN);
	const id = new URL(page.url()).searchParams.get('request');
	expect(id).not.toEqual(outputPin.id);
	expect(JSON.parse(await pins.file('decks/pages/requests/' + id + '.json'))).toMatchObject({
		status: 'open', target: { segment: 'cover', marks: [{ n: 1, object: { from: '/title' } }] }
	});
	expect(await pins.file(file)).toEqual(original);
});

test('가리킨 제목을 고치고 답하면 같은 슬라이드를 열고 이전 번호를 숨긴 채 다시 가리킨다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/pages/edit?segment=part');
	await page.locator('[data-pin-point]').click(OPEN);
	await expect(page.locator('[data-picture-input]')).toBeVisible(OPEN);
	await clickInEditor(page, 'h2[data-object-from="/title"]');
	await expect(field(page)).toHaveValue('①', OPEN);
	await field(page).fill('①을 짧게 줄여 주세요.');
	await post(page, 201);
	await expect(page.locator('[data-pin-number="1"]')).toBeVisible(OPEN);
	const id = new URL(page.url()).searchParams.get('request');
	if (!id) throw new Error('저장된 요청의 주소가 없다');
	await page.getByRole('radio', { name: '내용', exact: true }).click();
	const title = page.getByRole('textbox', { name: '제목', exact: true });
	const saved = page.waitForResponse((res) => res.request().method() === 'PUT' && new URL(res.url()).pathname === '/api/decks/pages');
	await title.fill('규칙 110까지');
	await title.blur();
	expect((await saved).status()).toBe(204);
	await pins.reply('pages', id, '제목을 줄였습니다.');

	const list = pins.url + '/requests?deck=pages&request=' + id;
	await page.goto(list);
	const detail = page.locator('[data-request-detail]');
	await expect(detail.locator('[data-request-issue]')).toHaveText('①의 원본 자료가 바뀌었거나 사라져 이전 표시를 숨겼습니다.', OPEN);
	await expect(detail.locator('[data-request-picture] img')).toBeVisible(OPEN);
	await expect(detail.locator('[data-request-area], [data-pin-mark] a')).toHaveCount(0);
	await detail.getByRole('link', { name: '대상 열기' }).click();
	for (const direct of [false, true]) {
		if (direct) await page.goto(pins.url + '/decks/pages/edit?request=' + id + '&mark=1');
		await expect(page.locator('[data-pin-reply]')).toHaveText('제목을 줄였습니다.', OPEN);
		await expect(page.locator('[data-canvas-wrap] iframe')).toHaveAttribute('data-drawn-segment', 'part', OPEN);
		await expect(page.locator('[data-pin-mark="1"]')).toContainText('생명 게임에서 규칙 110까지');
		await expect(page.locator('[data-pin-number], [data-pin-mark] [aria-pressed]')).toHaveCount(0);
	}
	await page.goto(list);
	await detail.getByRole('link', { name: '가리켜 적기' }).click(OPEN);
	await expect(page.locator('[data-picture-input]')).toBeVisible(OPEN);
	await clickInEditor(page, 'h2[data-object-from="/title"]');
	await expect(page.locator('[data-pin-mark="1"]')).toContainText('규칙 110까지', OPEN);
	await expect(page.locator('[data-pin-mark="1"]')).not.toContainText('생명 게임에서');
});

test.describe('휴대폰의 요청 상세와 편집기', () => {
	const id = 'e3ec6c96-ff65-417f-ab9f-6d3f85a1e7f5';
	const file = 'decks/pages/requests/' + id + '.json';
	const original = JSON.stringify({
		id, at: '2026-12-25T12:00:00.000Z', status: 'open', target: { segment: 'density' }, text: '눈금을 확인해 주세요.'
	});
	test.use({
		viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 3,
		own: { fill: (root: string) => writeFile(join(root, file), original) }
	});

	/** 고정 머리줄 뒤에 있는 단추와 그림도 뷰포트 안에 든다. 가운데와 네 귀에 실제로 입력이 닿는지 확인한다. */
	async function reachable(controls: Locator) {
		await expect.poll(() => controls.evaluateAll((nodes) => nodes.flatMap((node) => {
			const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
			const inset = node.hasAttribute('data-picture-input') ? 1 : 5;
			const points = [[left + width / 2, top + height / 2],
				[left + inset, top + inset], [right - inset, top + inset],
				[left + inset, bottom - inset], [right - inset, bottom - inset]];
			const missed = points.filter(([x, y]) => !node.contains(document.elementFromPoint(x, y)));
			return width >= 44 && height >= 44 && !missed.length ? [] :
				[{ name: node.getAttribute('aria-label') ?? node.textContent, width, height, missed }];
		}))).toEqual([]);
	}

	test('좁은 터치 화면에서도 가리켜 적기를 바로 열고 요청 메뉴에서 영역 선택을 쓸 수 있다', async ({ page, pins }) => {
		await page.goto(pins.url + '/decks/pages/edit?segment=density');
		const head = page.locator('[data-editor-stage] .stage-title');
		const add = button(head, '슬라이드 추가 창 열기');
		const point = button(head, '가리켜 적기');
		const menu = button(head, '요청 남기기');
		await expect(point).toBeEnabled(OPEN);
		for (const width of [432, 431, 390, 384, 383, 360, 349, 348, 320]) {
			await page.setViewportSize({ width, height: 640 });
			await expect(point).toBeVisible();
			await expect(menu).toBeVisible();
			await expect(head.locator('.count')).toBeVisible({ visible: width > 348 });
			await expect(point.locator('svg')).toBeVisible();
			await expect(button(head, '에이전트용 주소 복사')).toBeVisible({ visible: width >= 416 });
			const controls = head.locator('button:visible');
			await expect(controls).toHaveCount(width >= 416 ? 8 : 7);
			await reachable(controls);
			// 화면 폭을 바꾸면 단추의 안쪽 여백이 변하는 동안 두 단추가 함께 움직인다. 같은 프레임에서 간격을 잰다.
			const gap = await add.or(point).evaluateAll((buttons) => {
				if (buttons.length !== 2) throw new Error('추가와 가리켜 적기 단추를 확인할 수 없습니다.');
				const [left, right] = buttons;
				return right.getBoundingClientRect().left - left.getBoundingClientRect().right;
			});
			expect(gap, width + 'px').toBeCloseTo(4, 1);
			expect(await head.evaluate((node) => [node.scrollWidth - node.clientWidth, node.getBoundingClientRect().height]), width + 'px').toEqual([0, 61]);
		}
		await menu.tap();
		const area = page.getByRole('menuitem', { name: '영역 선택', exact: true });
		await expect(area).toBeEnabled();
		await reachable(area);
		await area.tap();
		await expect(surface(page)).toBeFocused();
		await expect(head.locator('.count')).toBeVisible();
		await reachable(head.locator('[data-pin-tools] button'));
		await button(head, '선택 취소').tap();
		await expect(menu).toBeFocused();
		await point.tap();
		await expect(page.locator('[data-picture-input]')).toBeVisible();
		await button(head, '가리키기 취소').tap();
		await expect(point).toBeFocused();
	});

	test('편집기 다중 선택은 원본에서 두 점을 고르고 글을 쓰는 동안 도구·그림·두 설명·남기기를 함께 보인다', async ({ page, pins }) => {
		const copies = await clipboard(page);
		await page.goto(pins.url + '/requests?request=' + id + '&deck=pages');
		const detail = page.locator('[data-request-detail]');
		const copy = button(detail, '이 요청만 복사');
		const point = detail.getByRole('link', { name: '가리켜 적기' });
		const href = '/decks/pages/edit?request=' + id;
		await expect(detail.locator('[data-request-target]')).toHaveAttribute('href', href, OPEN);
		await expect(point).toHaveAttribute('href', href + '&related=1', OPEN);
		await expect(copy).toBeInViewport({ ratio: 1 });
		await expect(point).toBeInViewport({ ratio: 1 });
		await reachable(copy.or(point));
		await copy.tap();
		const dialog = page.getByRole('dialog', { name: '요청 1건 전달' });
		await expect.poll(() => copies).toHaveLength(1);
		await button(dialog, '닫기').tap();
		await expect(dialog).toBeHidden();
		await point.tap();
		const picture = page.locator('[data-picture-input]');
		await expect(picture).toBeVisible(OPEN);
		await expect(page.locator('[data-canvas-wrap] iframe')).toHaveAttribute('data-drawn-segment', 'density', OPEN);
		await expect(field(page)).toHaveValue('');
		const top = () => picture.evaluate((node) => node.getBoundingClientRect().top);
		const start = await top();
		for (const n of [1, 2]) {
			await clickInEditor(page, '[data-object-from="/values/0/' + n + '"]', true);
			const mark = page.locator('[data-picture-mark="' + n + '"]');
			const choices = page.locator('[data-picture-choices]');
			await expect(mark.or(choices).first()).toBeVisible(OPEN);
			if (await choices.isVisible()) {
				await choices.locator('[data-picture-candidate]').filter({ hasText: n * 20 + '세대' }).first().tap();
			}
			await expect(mark).toBeVisible(OPEN);
			await expect(field(page)).not.toBeFocused();
			expect(await top()).toBeCloseTo(start, 0);
		}
		await expect(field(page)).toHaveValue('①②');
		const form = page.locator('[data-pin-composer]');
		const submit = button(form, '남기기');
		const write = button(page, '글 쓰기 · 2');
		const tools = page.locator('[data-pin-tools] button');
		const numbers = page.locator('[data-picture-mark] [data-mark-number]');
		const controls = tools.or(picture).or(form.locator('button, textarea'));
		for (const [width, height] of [[390, 844], [375, 812], [360, 800]]) {
			await page.setViewportSize({ width, height });
			await write.tap();
			await expect(field(page)).toBeFocused();
			const writing = await top();
			await field(page).fill('①과 ②의 값을 표시해 주세요.');
			expect(await top()).toBeCloseTo(writing, 0);
			await expect(picture).toBeInViewport({ ratio: 1 });
			await expect(numbers).toHaveText(['①', '②']);
			for (const number of await numbers.all()) await expect(number).toBeInViewport({ ratio: 1 });
			for (const n of [1, 2]) {
				const mark = form.locator('[data-pin-mark="' + n + '"]');
				await expect(mark).toBeInViewport({ ratio: 1 });
				expect((await mark.boundingBox())?.height).toBe(44);
			}
			await expect(submit).toBeInViewport({ ratio: 1 });
			await reachable(controls);
			const bottom = await form.evaluate((node) => innerHeight - node.getBoundingClientRect().bottom);
			expect(bottom).toBeGreaterThanOrEqual(7);
		}

		// 앞뒤 단추는 가리키는 동안 잠겨 있으므로 눌러 보는 대신 머리줄이 가리지 않는지 잰다.
		const turns = page.locator('[data-editor-stage] .turns');
		const cancel = button(page, '② 고르기 취소');
		for (const [width, height] of [[320, 640], [844, 390], [390, 568]]) {
			await page.setViewportSize({ width, height });
			await field(page).evaluate((node) => { node.blur(); window.scrollTo(0, 0); });
			await field(page).focus();
			await expect(field(page)).toBeInViewport({ ratio: 1 });
			await expect(submit).toBeInViewport({ ratio: 1 });
			for (const n of ['①', '②']) {
				await button(form, n === '①' ? '① 규칙 30 · 20세대 · 52.7' : '② 다시 고르기').tap();
				await expect(numbers).toHaveText([n]);
				await expect(numbers).toBeInViewport({ ratio: 1 });
				await expect(picture).toBeInViewport({ ratio: 1 });
				await expect(turns.locator('.count')).toBeVisible();
				const bar = await page.locator('[data-editor-bar]').evaluate((node) => node.getBoundingClientRect().bottom);
				expect(await turns.locator('button, .count').evaluateAll((nodes) => Math.min(...nodes.map((node) => node.getBoundingClientRect().top)))).toBeGreaterThanOrEqual(bar);
				await reachable(tools.or(picture));
				if (n === '①') await expect(cancel).toHaveCount(0);
				else {
					await expect(cancel).toBeEnabled();
					await expect(submit).toBeDisabled();
					await cancel.tap();
					await expect(numbers).toHaveText(['①', '②']);
					await expect(button(page, '가리키기 취소')).toBeEnabled();
					await expect(submit).toBeEnabled();
				}
				await write.tap();
				await expect(field(page)).toHaveValue('①과 ②의 값을 표시해 주세요.');
			}
		}
		await expect(submit).toBeInViewport({ ratio: 1 });
		await submit.tap();
		await expect(page.locator('[data-pin-request]')).toContainText('[관련 요청] ' + file, OPEN);
		expect(new URL(page.url()).searchParams.get('request')).not.toBe(id);
		expect(await pins.file(file)).toBe(original);
	});
});
