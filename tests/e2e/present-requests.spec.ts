/** 발표 화면에서 보던 그림을 가리켜 요청하고, 고친 내용을 보던 자리에서 이어 보기까지를 실제 브라우저와 허브로 본다. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { axe } from '../helpers/hub-screen.ts';
import { test } from '../helpers/request-pins.ts';

test.use({ viewport: { width: 1440, height: 900 } });
// 라이브가 바뀔 때마다 허브가 그 판을 빌드한다.
test.describe.configure({ timeout: 180_000 });

/** 라이브 저장이나 빌드가 끝나 화면이 바뀔 때까지 기다리는 시간 */
const SAVED = { timeout: 90_000 };
const field = (page: Page) => page.getByRole('textbox', { name: '요청 내용' });
const status = (page: Page) => page.locator('.ph-request-status');
const title = (page: Page) => page.locator('.ph-stage:not([inert]) h2, .ph-stage:not([inert]) h1').first();

/** 예제 덱의 그 자리를 열고 그림이 설 때까지 기다린다. 자리 2 는 첫 구간의 진행도 0.4 인 멈춤점이다 */
async function open(page: Page, url: string, at: number): Promise<void> {
	await page.goto(`${url}/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=${at}`);
	await page.evaluate(() => window.__deck.ready());
}

/** 제목 한가운데의 화면 좌표 */
async function middle(page: Page): Promise<[number, number]> {
	const box = await title(page).boundingBox();
	if (box === null) throw new Error('제목이 없다');
	return [box.x + Math.min(box.width, 200) / 2, box.y + box.height / 2];
}

test('누른 글과 끌어 두른 곳이 글에 적은 번호대로 요청 파일에 남고, 고치면 보던 자리에서 새 내용을 연다', async ({ page, pins }) => {
	await open(page, pins.url, 2);
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	await page.mouse.click(...await middle(page));
	await expect(field(page)).toHaveValue('①');
	await page.keyboard.type(' 제목을 줄이고 ');
	const layer = await page.locator('.ph-pointing').boundingBox();
	if (layer === null) throw new Error('고르는 층이 없다');
	const [x, y] = [layer.x + layer.width * 0.5, layer.y + layer.height * 0.5];
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + layer.width * 0.25, y + layer.height * 0.2, { steps: 4 });
	await page.mouse.up();
	await expect(field(page)).toHaveValue('① 제목을 줄이고 ②');
	await expect(page.locator('.ph-mark')).toHaveText(['①', '②']);
	await page.keyboard.type(' 여기는 비워 줘');
	expect(await axe(page, '.ph-request')).toEqual([]);
	await page.keyboard.press('ControlOrMeta+Enter');
	await expect(field(page)).toBeHidden();
	await expect(status(page)).toContainText('1번 슬라이드에 요청을 남겼습니다', SAVED);
	expect(await axe(page, '.ph-request-status')).toEqual([]);

	const path = await pins.git('diff', '--name-only', 'HEAD^');
	const saved = JSON.parse(await pins.file(path));
	expect(saved).toMatchObject({
		text: '① 제목을 줄이고 ② 여기는 비워 줘',
		target: {
			segment: 'board-rules', beat: 0.4,
			marks: [{ n: 1, object: { data: { text: '작은 규칙이 무늬가 되기까지' }, from: '/title' } }, { n: 2 }]
		}
	});
	expect(saved.target.marks[1].object).toBeUndefined();
	// 두른 네모는 1280×720 캔버스에서 가로 1/4, 세로 1/5 이다
	expect(saved.target.marks[1].region.w).toBeCloseTo(320, -1);
	expect(saved.target.marks[1].region.h).toBeCloseTo(144, -1);

	// 에이전트가 덱을 고쳐 라이브에 커밋하고 답한다. 발표 화면은 저절로 바뀌지 않는다
	const deck = JSON.parse(await pins.file('decks/demo/deck.json'));
	deck.segments[0].props.title = '작은 규칙과 무늬';
	await writeFile(join(pins.root, 'decks/demo/deck.json'), JSON.stringify(deck, null, '\t') + '\n');
	await pins.git('-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', 'commit', '-qam', '제목을 줄인다');
	const id = path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
	await pins.reply('demo', id, '제목을 줄였습니다.');
	await expect(status(page)).toContainText('1번 슬라이드 수정됨', SAVED);
	await expect(status(page)).toContainText('제목을 줄였습니다.');
	await expect(title(page)).toHaveText('작은 규칙이 무늬가 되기까지');
	await page.keyboard.press('u');
	await expect(title(page)).toHaveText('작은 규칙과 무늬', SAVED);
	await expect(page).toHaveURL(/&at=2$/);
	await expect(status(page)).toBeHidden();
});

test('한글을 조합하는 중에 그림을 눌러도 쓰던 글자가 남고 그 뒤에 번호가 들어간다', async ({ page, pins, browserName }) => {
	test.skip(browserName !== 'chromium', '조합 중인 글자를 넣는 길이 Chromium 에만 있다');
	await open(page, pins.url, 2);
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	const input = await page.context().newCDPSession(page);
	await input.send('Input.insertText', { text: '이 제' });
	for (const text of ['ㅁ', '모', '목']) await input.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
	await expect(field(page)).toHaveValue('이 제목');
	await page.mouse.click(...await middle(page));
	await expect(field(page)).toHaveValue('이 제목 ①');
	await expect(page.locator('.ph-mark')).toHaveCount(1);
	// 넣은 번호는 되돌리기로 지워지고, 둘레도 함께 사라진다
	await page.keyboard.press('ControlOrMeta+z');
	await expect(field(page)).toHaveValue('이 제목');
	await expect(page.locator('.ph-mark')).toHaveCount(0);
});

test('적는 칸을 여닫는 동안 그림이 멈추고, 적다가 누른 넘기기 키는 덱을 넘기지 않는다', async ({ page, pins }) => {
	await open(page, pins.url, 2);
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	await page.keyboard.type('u r f b');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Space');
	await expect(field(page)).toHaveValue('u r f b ');
	await expect(page).toHaveURL(/&at=2$/);
	// 다른 슬라이드로 넘기면 고르는 층이 걷히고, 그 슬라이드로 돌아갈 수 있다
	await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
	await page.keyboard.press('End');
	await expect(page).toHaveURL(/&at=8$/);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-pointing')).toBeHidden();
	await page.getByRole('button', { name: '그 슬라이드로' }).click();
	await expect(page).toHaveURL(/&at=2$/);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-pointing')).toBeVisible();
	await page.getByRole('button', { name: '취소' }).click();
	await expect(field(page)).toBeHidden();
	await page.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=3$/);
});
