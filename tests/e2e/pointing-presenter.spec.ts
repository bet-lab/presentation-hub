import { expect } from '@playwright/test';
import { test } from '../helpers/request-pins.ts';

test.use({ viewport: { width: 1280, height: 720 } });
test.describe.configure({ timeout: 120_000 });

test('발표자 보기에서 취소한 답은 버리고, 고른 메모와 차트의 두 점만 공동 요청으로 보낸다', async ({ page, pins, context }) => {
	const url = pins.url + '/decks/pages/present#s=0123456789abcdef0123456789abcdef&at=8';
	const before = await pins.git('rev-parse', 'HEAD');
	const posts: unknown[] = [];
	context.on('request', (request) => {
		if (request.method() === 'POST' && request.url() === pins.url + '/api/requests') posts.push(request.postDataJSON());
	});
	await page.goto(url);
	await page.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked');
	await expect(view.locator('.ph-presenter-stop[aria-current]')).toHaveAttribute('data-at', '8');
	const text = '①과 ②의 수치를 비교해 주세요.';
	const privateMemo = '여기서 잠시 쉬고 다음 장으로';
	for (const memo of [privateMemo, text]) {
		await view.keyboard.press('m');
		await view.keyboard.press('r');
		const input = view.getByRole('textbox', { name: '개인 메모' });
		await input.fill(memo);
		await input.press('Control+Enter');
		await expect(input).toHaveCount(0);
	}
	await view.keyboard.press('o');
	await view.getByRole('button', { name: '표시한 장면만' }).click();
	const row = view.locator('.ph-review-entry').filter({ hasText: text });
	await row.getByRole('button', { name: '수정 요청' }).click();
	await expect(view.locator('.ph-review-body')).not.toContainText(privateMemo);
	const send = view.getByRole('button', { name: '요청 보내기' });
	const surface = view.getByRole('button', { name: '수정할 영역 표시' });
	await expect(surface).toBeVisible({ timeout: 30_000 });
	await expect(view.getByText('선택한 대상 없음', { exact: true })).toBeVisible();
	// 청중 창은 덱과 같은 크기다. 실제 점의 중심을 발표자 보기의 그림 크기에 맞춘다.
	const clickPoint = async (id: string) => {
		const point = await page.locator(`.ph-stage:not([inert]) circle[data-object-id="${id}"]`).boundingBox();
		const box = await surface.boundingBox();
		if (!point || !box) throw new Error('차트 점이나 요청 그림이 없습니다.');
		await surface.click({ position: {
			x: (point.x + point.width / 2) * box.width / 1280, y: (point.y + point.height / 2) * box.height / 720
		} });
	};
	const labels = view.locator('.ph-review-pins li');
	const first = '① 점 1-2 · 규칙 30 · 20세대 · 52.7';
	await clickPoint('1-2');
	await expect(labels).toHaveText([first], { timeout: 15_000 });

	// 실제 카드의 응답을 붙들어 두었다가 선택을 취소한 뒤에 돌려준다.
	const late = await view.evaluateHandle(() => {
		const held = { reply: null as MessageEvent | null };
		window.addEventListener('message', function hold(event) {
			if (event.data?.type !== 'picture-found') return;
			event.stopImmediatePropagation();
			window.removeEventListener('message', hold, true);
			held.reply = event;
		}, true);
		return held;
	});
	await clickPoint('1-3');
	await expect.poll(() => late.evaluate(({ reply }) => !!reply), { timeout: 15_000 }).toBe(true);
	await expect(send).toBeDisabled();
	await view.getByRole('button', { name: '선택 취소' }).click();
	await expect(send).toBeEnabled();
	await late.evaluate(({ reply }) => { if (reply) window.dispatchEvent(reply); });
	await expect(labels).toHaveText([first]);

	const choices = view.locator('.ph-review-choice');
	await clickPoint('2-1');
	await expect(choices).toHaveCount(2, { timeout: 15_000 });
	await expect(send).toBeDisabled();
	await view.keyboard.press('Escape');
	await expect(choices).toHaveCount(0);
	await expect(labels).toHaveText([first]);
	await clickPoint('2-1');
	await choices.filter({ hasText: '규칙 30 · 0세대 · 49.4' }).click();
	await expect(labels).toHaveText([first, '② 점 1-1 · 규칙 30 · 0세대 · 49.4']);
	await expect(view.getByText('선택한 대상 ① ②', { exact: true })).toBeVisible();
	await expect(view.getByRole('button', { name: '마지막 대상 취소' })).toBeVisible();
	await expect(page).toHaveURL(url);
	expect(posts).toEqual([]);
	const response = view.waitForResponse((r) => r.request().method() === 'POST' && r.url() === pins.url + '/api/requests');
	await send.click();
	const saved = await response;
	expect(saved.status()).toBe(201);
	const receipt = await saved.json();
	await expect(row).toContainText('접수됨');
	expect(posts).toEqual([{ deck: 'pages', picture: expect.stringMatching(/^[a-f0-9]{64}$/), text, target: receipt.target }]);
	expect(JSON.stringify(posts)).not.toContain(privateMemo);
	const code = { file: 'hub/src/scenes/chart/Scene.svelte', line: expect.any(Number) };
	expect(receipt).toMatchObject({ status: 'open', text, target: { segment: 'density', marks: [
		{ n: 1, object: { name: '점', id: '1-2', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' }, from: '/values/0/1', code } },
		{ n: 2, object: { name: '점', id: '1-1', data: { 계열: '규칙 30', 범주: '0세대', 값: '49.4' }, from: '/values/0/0', code } }
	] } });
	expect(receipt).not.toHaveProperty('picture');
	expect(receipt.target).not.toHaveProperty('picture');
	const file = 'decks/pages/requests/' + receipt.id + '.json';
	expect(await pins.git('diff', '--name-only', before, 'HEAD')).toBe(file);
	expect(JSON.parse(await pins.file(file))).toEqual(receipt);
	await expect(page).toHaveURL(url);
});
