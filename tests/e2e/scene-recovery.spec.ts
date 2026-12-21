import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 시험 사본 안에서만 갱신을 보류한다. 실제 본문과 틀의 마지막 확인 값은 별도로 검사한다.
const body = `export function mount(root, input) {
	const count = document.createElement('button');
	const text = document.createElement('p');
	count.textContent = '선택 전';
	count.onclick = () => { count.textContent = '선택함'; };
	root.append(count, text);
	let latest;
	function update(value) {
		latest = value;
		if (text.dataset.hold && value.progress === 0.99) {
			text.dataset.waiting = 'yes';
			return new Promise(resolve => text.addEventListener('release', () => {
				if (latest === value) text.textContent = String(value.progress);
				delete text.dataset.waiting;
				resolve();
			}, {once:true}));
		}
		if (text.dataset.fail && value.progress === 0.98) throw new Error('갱신 거절');
		text.textContent = String(value.progress);
	}
	update(input);
	return { update, destroy() { root.replaceChildren(); } };
}`;

const original = 'report';
const variant = 'report--wide';
const another = 'report--compact';
const matched = '원본과 같은 내용으로 비교';
let hub: Hub;
let cleanup: (() => Promise<void>) | undefined;
test.beforeAll(async () => {
	test.setTimeout(90_000);
	const content = await copyExampleContent();
	cleanup = content.cleanup;
	const source = join(content.root, 'scenes/sample-card/scene.ts');
	const definition = await readFile(source, 'utf8');
	for (const id of [original, variant, another]) {
		const dir = join(content.root, 'scenes', id);
		await mkdir(dir);
		await writeFile(join(dir, 'scene.ts'), definition.replace("id: 'sample-card',",
			`id: '${id}', ${id === original ? '' : "variantOf: 'report',"}`).replace("name: '카드'", `name: '${id}'`));
		await writeFile(join(dir, 'preview.json'), JSON.stringify({ title: id }));
		await writeFile(join(dir, 'mount.ts'), body);
	}
	hub = await startHub({ content: content.root });
});

test.afterAll(async () => {
	await cleanAll([async () => hub?.close(), async () => cleanup?.()]);
});

async function open(page: Page, id = variant) {
	await page.route('**/thumbnail*', (route) => route.fulfill({ status: 503, body: '' }));
	await page.goto(hub.url + '/scenes?scene=' + id);
	const frames = page.getByTestId('scene-player');
	const left = frames.first();
	const right = frames.nth(1);
	await expect(left).toHaveAttribute('data-mounted', original, { timeout: 40_000 });
	const pick = (key: string) => page.locator('button[data-scene-id="' + key + '"]').click();
	return {
		left, right, pick, slider: page.getByRole('slider'), confirmed: page.getByText(matched),
		retry: page.getByRole('button', { name: '다시 그리기' }),
		leftText: left.contentFrame().locator('p'), rightText: right.contentFrame().locator('p')
	};
}

test('보류·늦은 성공·이전 순번·거절을 구분하고 현재 진행도로 변형만 다시 그린다', async ({ page }) => {
	test.setTimeout(90_000);
	const { left, right, leftText, rightText, slider, confirmed, retry } = await open(page);
	await expect(confirmed).toBeVisible();
	await page.getByRole('button', { name: '원본 직접 조작' }).click();
	const selection = left.contentFrame().getByRole('button');
	await selection.click();
	await page.keyboard.press('Escape');
	await rightText.evaluate((text) => { text.dataset.hold = text.dataset.fail = 'yes'; });
	await slider.press('End');
	await expect(right).toHaveAttribute('data-progress', '1');
	const pause = async () => {
		await slider.press('ArrowLeft');
		await expect(rightText).toHaveAttribute('data-waiting', 'yes');
		await expect(leftText).toHaveText('0.99');
		await expect(rightText).toHaveText('1');
		await expect(right).toHaveAttribute('data-progress', '1');
		await expect(confirmed).toHaveCount(0);
	};
	await pause();
	await expect(page.getByText('99% 반영 중 · 마지막 확인 100%')).toBeVisible();
	await expect(retry).toBeVisible({ timeout: 9000 });
	await retry.focus();
	await rightText.dispatchEvent('release');
	await expect(rightText).toHaveText('0.99');
	await expect(right).toHaveAttribute('data-progress', '0.99');
	await expect(confirmed).toBeVisible();
	await expect(retry).toHaveCount(0);
	await expect(page.getByRole('button', { name: '변형 직접 조작' })).toBeFocused();
	await slider.press('End');
	await expect(right).toHaveAttribute('data-progress', '1');
	await pause();
	await slider.press('ArrowLeft');
	await expect(page.getByTestId('scene-failure')).toContainText('갱신 거절');
	await rightText.dispatchEvent('release');
	await expect(rightText).not.toHaveAttribute('data-waiting', 'yes');
	await expect(confirmed).toHaveCount(0);
	await expect(right).toHaveAttribute('data-progress', '1');
	await slider.press('End');
	await expect(confirmed).toBeVisible();
	await pause();
	await expect(retry).toBeVisible({ timeout: 9000 });
	await retry.press('Enter');
	await expect(confirmed).toBeVisible();
	await expect(rightText).toHaveText('0.99');
	await expect(leftText).toHaveText('0.99');
	await expect(right).toHaveAttribute('data-progress', '0.99');
	await expect(selection).toHaveText('선택함');
	await expect(page.getByRole('button', { name: '변형 직접 조작' })).toBeFocused();
});

for (const asset of ['테마', '글꼴']) {
	test(`단독의 ${asset} 대체 표시를 비교와 갱신 뒤에도 알리고 원본 문서만 복구한다`, async ({ page }) => {
		test.setTimeout(70_000);
		const style = asset === '테마';
		await page.route(style ? /\/themes\/default\/[^/]+\.css$/ : /\/themes\/default\/.*\.woff2$/,
			(route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
		const { left, right, pick, slider, confirmed, retry } = await open(page, original);
		const theme = left.contentFrame().locator('.ph-theme[data-theme="default"]');
		if (style) await expect(theme).toHaveCount(0);
		const warning = page.locator('[data-preview="원본"] [role="status"]');
		await expect(page.getByRole('button', { name: '장면 직접 조작' })).toBeEnabled();
		await pick(variant);
		await expect(right).toHaveAttribute('data-mounted', variant);
		await expect(confirmed).toHaveCount(0);
		await expect(warning).toContainText(style ? '기본 테마를 불러오지 못해' : '대체 글꼴');
		await page.getByRole('button', { name: '변형 직접 조작' }).click();
		const selection = right.contentFrame().getByRole('button');
		await selection.click();
		await page.keyboard.press('Escape');
		await slider.press('End');
		for (const frame of [left, right]) await expect(frame).toHaveAttribute('data-progress', '1');
		await expect(confirmed).toHaveCount(0);
		await retry.press('Enter');
		await expect(confirmed).toBeVisible();
		await expect(theme).toHaveCount(1);
		await expect(retry).toHaveCount(0);
		await expect(selection).toHaveText('선택함');
		await expect(page.getByRole('button', { name: '원본 직접 조작' })).toBeFocused();
	});
}

test('응답 없는 플레이어 문서는 그쪽만 다시 그리거나 다른 비교를 고르면 새로 연다', async ({ page }) => {
	test.setTimeout(90_000);
	const { left, right, pick, confirmed, retry } = await open(page, original);
	await page.getByRole('button', { name: '장면 직접 조작' }).click();
	const selection = left.contentFrame().getByRole('button');
	await selection.click();
	await page.keyboard.press('Escape');
	for (const action of ['retry', 'switch']) {
		await page.route(/\/g\/[a-f0-9]{16}\/player\.html$/, (route) =>
			route.fulfill({ status: 503, contentType: 'text/html', body: '<p>unavailable</p>' }), { times: action === 'retry' ? 2 : 1 });
		await pick(variant);
		await expect(retry).toBeVisible({ timeout: 9000 });
		await expect(confirmed).toHaveCount(0);
		await expect(page.getByText('플레이어가 응답하지 않습니다.')).toBeVisible();
		if (action === 'retry') {
			await retry.press('Enter');
			await expect(retry).toHaveCount(0);
			await expect(retry).toBeFocused({ timeout: 9000 });
			await retry.press('Enter');
		} else await pick(another);
		await expect(right).toHaveAttribute('data-mounted', action === 'retry' ? variant : another);
		await expect(confirmed).toBeVisible();
		await expect(selection).toHaveText('선택함');
		await pick(original);
		await expect(right).toHaveCount(0);
	}
});
