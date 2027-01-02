/** 상자 도구가 내려가 있거나 새 그림을 기다리는 동안에도, 고른 표시와 실제로 고칠 상자가 어긋나지 않는다. 파일을 지키는 것이 먼저라 저장된 덱으로 판정한다. */
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { button, select, stage, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const words = (text: string, x: number, width = 100) => ({
	kind: 'text', x, y: 120, width, height: 80, text, rotation: 0, group: 0, appear: 0, color: '--color-text-primary', font: '--font-sans'
});
const three = [words('A', 100), words('B', 460), words('C', 800)];
const free = (id: string, boxes: object[], more: object = {}) => ({ id, scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: JSON.parse(JSON.stringify(boxes)) }, beats: [], ...more });

const tools = (page: Page) => page.locator('[data-slot="free-layout-tools"]');
const cover = (page: Page) => page.getByRole('application', { name: '편집 화면' });
const grid = (page: Page) => button(page, '격자 맞춤');
const align = (page: Page) => button(page, '정렬');
const api = (page: Page) => new URL(page.url()).origin + '/api/decks/demo';
const rows = async (page: Page) => (await (await page.request.get(api(page))).json()).segments;
const lefts = (page: Page) => stage(page).locator('[data-box]').evaluateAll((nodes) => nodes.map((node) => node instanceof HTMLElement ? node.style.left : ''));
const picked = (page: Page, ...indexes: number[]) => indexes.length ? expect(tools(page)).toHaveAttribute('data-picked', indexes.join(' ')) :
	expect(tools(page)).not.toHaveAttribute('data-picked');

async function press(page: Page, index: number) {
	const box = await stage(page).locator(`[data-box="${index}"]`).boundingBox();
	if (!box) throw new Error('상자가 없다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function add(page: Page, index: number) {
	await page.keyboard.down('Shift');
	await press(page, index);
	await page.keyboard.up('Shift');
}
async function open(page: Page, id: string, ...indexes: number[]) {
	await select(page, id);
	await expect(grid(page)).toBeEnabled();
	for (const [at, index] of indexes.entries()) await (at ? add : press)(page, index);
	await picked(page, ...indexes);
}
/** 다른 곳에서 첫 상자와 셋째 상자를 맞바꾸고 가운데 상자를 25px 옮긴다 */
async function swap(page: Page) {
	const before = await page.request.get(api(page)), deck = await before.json();
	const { props } = deck.segments.find(({ id }: { id: string }) => id === 'one'), [a, b, c] = props.boxes;
	props.boxes = [c, { ...b, y: b.y === 120 ? 145 : 120 }, a];
	const put = await page.request.put(api(page), {
		headers: { 'content-type': 'application/json', origin: new URL(page.url()).origin, 'if-match': before.headers().etag }, data: JSON.stringify(deck, null, '\t') + '\n'
	});
	expect(put.status(), await put.text()).toBe(204);
	return deck.segments;
}
/** 무대가 다 그렸다는 답을 붙들어 새 그림을 기다리는 동안을 늘린다. 돌려준 함수가 온 차례대로 전한다 */
async function holdDrawings(page: Page) {
	const gate = await page.evaluateHandle(() => {
		const send = window.postMessage.bind(window), kept: unknown[] = [];
		window.postMessage = (data: { type?: string }, to?: unknown) => { if (data.type === 'preview-drawn') kept.push(data); else send(data, String(to)); };
		return () => {
			window.postMessage = send;
			const source = document.querySelector<HTMLIFrameElement>('[data-editor-stage] iframe')?.contentWindow;
			for (const data of kept) window.dispatchEvent(new MessageEvent('message', { data, origin: location.origin, source }));
		};
	});
	return () => gate.evaluate((release) => release());
}
/** 글 칸에서 한글을 조합하던 채로 Shift를 누르고 상자를 더한다. 글이 그 순간에 확정돼 새 그림을 기다린다 */
async function addWhileComposing(page: Page, index: number) {
	await page.locator('[data-field-group="list"] textarea').click();
	await (await page.context().newCDPSession(page)).send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
	const release = await holdDrawings(page);
	await add(page, index);
	await expect(grid(page)).toBeDisabled();
	return release;
}

const version = (page: Page) => page.locator('[data-take="one-b"]');
const line = (page: Page) => page.getByRole('button', { name: /^전환: / });
/** 덮개를 여는 법과, 다른 곳의 변경이 스스로 끝내지 않은 덮개를 닫는 법. 까닭이 비었으면 도구가 붙은 채이거나, 편집기가 단축키를 모두 받지 않는다 */
const covers: Record<string, { show(page: Page): Promise<void>; hide(page: Page): Promise<void>; why: string }> = {
	'재생': {
		show: (page) => page.locator('[data-play]').click(),
		hide: async (page) => { if (await button(page, '멈추기').count()) await button(page, '멈추기').click(); }, why: '재생을 멈춘 뒤'
	},
	'직접 조작': {
		show: (page) => button(page, '직접 조작').click(),
		hide: async (page) => { if (await button(page, '직접 조작 끝내기').count()) await button(page, '직접 조작 끝내기').click(); }, why: ''
	},
	'버전 미리보기': {
		show: (page) => version(page).click(),
		hide: async (page) => { if (await version(page).getAttribute('aria-pressed') === 'true') await version(page).press('Escape'); }, why: '버전 미리보기를 끝낸 뒤'
	},
	'요청 쓰기': {
		show: async (page) => {
			await page.locator('[data-pin-menu]').click();
			await page.getByRole('menuitem', { name: '슬라이드 요청', exact: true }).click();
			await expect(page.getByRole('heading', { name: '요청 남기기' })).toBeVisible();
		},
		hide: (page) => button(page, '취소').click(), why: ''
	},
	'서식 복사': {
		show: async (page) => {
			await button(page, '서식 복사').click();
			await expect(page.locator('[data-copy-format]')).toBeVisible();
		},
		hide: (page) => button(page.locator('[data-copy-format]'), '취소').click(), why: '서식 복사를 끝낸 뒤'
	},
	'전환 훑기': {
		show: async (page) => {
			await line(page).click();
			await expect(line(page)).toHaveAttribute('aria-pressed', 'true');
		},
		hide: async (page) => { if (await line(page).getAttribute('aria-pressed') === 'true') await line(page).click(); }, why: ''
	}
};
const edits = [['ControlOrMeta+x', '잘라내세요'], ['ControlOrMeta+d', '복제하세요'], ['Delete', '삭제하세요']];
/** 덮개가 잡은 초점을 놓는다. 무대에 설 수 있으면 무대에 선다 */
async function stand(page: Page) {
	await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
	if (await cover(page).count()) await cover(page).focus({ timeout: 2_000 });
	return cover(page).evaluateAll(([node]) => !!node && node === document.activeElement);
}

test.describe('상자를 고른 채 도구가 내려가면', () => {
	for (const [name, { show, hide, why }] of Object.entries(covers)) {
		test(`${name} 동안 누른 ⌘X·⌘D·⌘C·Delete는 고른 표시 없이 상자를 고치지 않고, 그사이 다른 곳에서 차례가 바뀌면 다른 상자를 고르지도 않는다`, async ({ page, controls }) => {
			await controls.open((deck) => {
				const beats = [{ at: 0.5, auto: 60_000 }, { at: 0.9 }];
				deck.segments = [free('two', []), free('one', three, { beats, takes: [
					{ id: 'one', name: '버전 1', use: true },
					{ id: 'one-b', name: '버전 2', scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: [words('D', 300)] }, beats }
				] })];
			});
			await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
			// 서식 복사는 하나만 골라야 켤 수 있다
			await open(page, 'one', ...name === '서식 복사' ? [0] : [0, 1]);
			await show(page);
			// 전환 훑기에서는 도구가 붙은 채라 고른 상자를 그대로 고친다
			if (name !== '전환 훑기') {
				const seated = await stand(page);
				for (const [key, ask] of edits) {
					await page.keyboard.press(key);
					// 무대에 초점이 설 수 없으면 Delete는 누구의 것도 아니다
					if (why && (seated || key !== 'Delete')) await expect(page.getByText(`${why} 상자를 ${ask}.`)).toBeVisible();
				}
				await controls.unchanged();
			}

			const after = await swap(page);
			// 목록의 이름은 첫 상자의 글이다
			await expect(page.locator('[data-segment-id="one"]')).toContainText('C', { timeout: 30_000 });
			await stand(page);
			await page.evaluate(() => navigator.clipboard.writeText('비어 있음'));
			await page.keyboard.press('ControlOrMeta+c');
			await page.waitForTimeout(300);
			expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain('presentation-hub/boxes@');
			for (const [key] of edits) await page.keyboard.press(key);
			await controls.unchanged();
			await hide(page);
			await expect(page.locator('[data-segment-id]')).toHaveCount(2);
			await expect(stage(page).locator('[data-box]')).toHaveText(['C', 'B', 'A']);
			await expect(grid(page)).toBeEnabled();
			await picked(page);
			await expect(align(page)).toBeDisabled();
			await controls.unchanged();
			expect(await rows(page)).toEqual(after);
		});
	}

	test('이력을 보는 동안 누른 ⌘X·⌘D·Delete는 아무것도 고치지 않고, 그사이 다른 곳에서 차례가 바뀌면 고른 상자가 없다', async ({ page, controls }) => {
		await controls.open((deck) => { deck.segments = [free('two', []), free('one', three)]; });
		await swap(page);
		await select(page, 'one');
		await expect(stage(page).locator('[data-box]')).toHaveText(['C', 'B', 'A'], { timeout: 30_000 });
		await open(page, 'one', 0, 1);
		await button(page, '이력').click();
		await page.getByRole('region', { name: '이력', exact: true }).locator('[data-version]').nth(1).click();
		await expect(stage(page).locator('[data-box]')).toHaveText(['A', 'B', 'C'], { timeout: 30_000 });
		await stand(page);
		for (const [key] of edits) await page.keyboard.press(key);
		const after = await swap(page);
		// 지난 판을 보는 동안에는 바뀐 것이 화면에 드러나지 않는다. 덱을 다시 읽을 때를 준다
		await page.waitForTimeout(3_000);
		await stand(page);
		for (const [key] of edits) await page.keyboard.press(key);
		await button(page.locator('[data-history-bar]'), '지금 덱 보기').click();
		await expect(stage(page).locator('[data-box="1"]')).toHaveCSS('top', '120px', { timeout: 30_000 });
		await expect(stage(page).locator('[data-box]')).toHaveText(['A', 'B', 'C']);
		await expect(grid(page)).toBeEnabled();
		await picked(page);
		await expect(align(page)).toBeDisabled();
		await controls.unchanged();
		expect(await rows(page)).toEqual(after);
	});
});

test('맞는 자리까지 11·12·13px이 남게 끌면, 화면 너비와 고른 수가 달라도 저장되는 자리가 같다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.segments = [free('one', [words('A', 100), words('B', 260), words('C', 700, 400)])]; });
	for (const count of [1, 2]) {
		for (const width of [1920, 1440, 1100, 390]) {
			await page.setViewportSize({ width, height: 1050 });
			for (const left of [11, 12, 13]) {
				await select(page, 'one');
				await expect(grid(page)).toBeEnabled();
				await cover(page).focus();
				await page.keyboard.press('Escape');
				await picked(page);
				// 하나는 고르지 않은 채 바로 끈다. 작은 무대에서는 고른 상자의 손잡이가 가운데까지 덮는다
				if (count > 1) {
					await press(page, 0);
					await add(page, 1);
				}
				const box = await stage(page).locator('[data-box="0"]').boundingBox(), all = await stage(page).boundingBox();
				if (!box || !all) throw new Error('상자가 없다');
				const x = box.x + box.width / 2, y = box.y + box.height / 2;
				await page.mouse.move(x, y);
				await page.mouse.down();
				await page.mouse.move(x + (600 - left) * all.width / 1280, y, { steps: 6 });
				await page.mouse.up();
				const at = left > 12 ? 700 - left : 700;
				await expect.poll(async () => (await lefts(page)).slice(0, count), { message: `${count}개 ${width} ${left}px` })
					.toEqual([at, at + 160].slice(0, count).map((value) => value + 'px'));
				await button(page, '되돌리기').click();
				await expect(button(page, '되돌리기')).toBeDisabled();
			}
		}
	}
});

test('한글을 조합하던 칸에서 Shift로 더하고 새 그림이 오기 전에 정렬해도, 켜져 있는 정렬이 고른 상자 모두에 듣는다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.segments = [free('one', three)]; });
	await open(page, 'one', 0);
	const release = await addWhileComposing(page, 1);
	await expect(tools(page).getByRole('status')).toHaveText('2개 선택');
	await align(page).click();
	await expect(page.getByRole('menuitemradio', { name: '고른 상자끼리' })).toBeEnabled();
	await page.getByRole('menuitem', { name: '왼쪽 맞춤' }).click();
	await expect.poll(() => lefts(page)).toEqual(['100px', '100px', '800px']);
	await release();
	await expect(grid(page)).toBeEnabled();
	await picked(page, 0, 1);
	await page.keyboard.press('ControlOrMeta+s');
	await expect.poll(async () => (await rows(page))[0].props.boxes.map(({ x }: { x: number }) => x), { timeout: 30_000 }).toEqual([100, 100, 800]);
});

test('Shift로 더한 상자는 저장이 잠겼다 풀려도 고른 채로 남는다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.segments = [free('one', three)]; });
	await open(page, 'one', 0);
	const note = join(controls.repo.root, 'outline.md');
	// 저장을 보내기 전에는 잠긴 것을 모르게 한다
	let sent = false;
	await page.route('**/api/decks/demo', async (route) => {
		if (route.request().method() === 'PUT') sent = true;
		if (sent) return route.continue();
		const response = await route.fetch(), headers: Record<string, string> = { ...response.headers(), 'x-deck-writable': '1' };
		delete headers['x-deck-held'];
		await route.fulfill({ response, headers });
	});
	await writeFile(note, '잠금');
	const refused = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/api/decks/demo'));
	const release = await addWhileComposing(page, 1);
	await page.keyboard.press('ControlOrMeta+s');
	expect((await refused).status()).toBe(409);
	await expect(page.locator('[data-save-banner]')).toContainText('허브 밖에서', { timeout: 30_000 });
	await unlink(note);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 60_000 });
	await release();
	await expect(grid(page)).toBeEnabled();
	await picked(page, 0, 1);
	await expect(align(page)).toBeEnabled();
});
