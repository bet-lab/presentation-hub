/** 내용을 고쳐도 요소에 덧씌운 값이 그 요소를 따라가고, 저장된 파일에도 그렇게 남는지 본다. */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { button, stage, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(150_000);

const entry = (name: string) => ({ kind: 'done', date: name + '년', name, text: '' });
const size = (tab: Page, name: string) => stage(tab).getByText(name, { exact: true });

test('목록 항목을 옮기고 지우고 글을 고치면 값이 그 항목을 따라가고, 되돌리면 처음 파일이다', async ({ page, controls }) => {
	const whole = { at: '/title', size: 44 };
	const own = { at: '/items/1/name', text: '둘째', size: 41 };
	await controls.open((deck) => {
		deck.segments = [{
			id: 'steps', scene: 'timeline', sceneVersion: 1, seed: 2,
			props: { title: '차례', items: ['첫째', '둘째', '셋째'].map(entry), now: '지금' },
			beats: [{ at: 1 }], adjust: [whole, own]
		}];
	});
	const order = page.getByRole('combobox', { name: '항목 순서', exact: true });
	await order.click();
	await page.getByRole('option', { name: /둘째/ }).click();
	await controls.roundTrip('setProps', () => button(page, '위로').click(), async (tab, deck, changed) => {
		expect(deck.segments[0].adjust).toEqual([whole, changed ? { ...own, at: '/items/0/name' } : own]);
		await expect(size(tab, '둘째')).toHaveCSS('font-size', '41px');
		await expect(size(tab, '첫째')).not.toHaveCSS('font-size', '41px');
	});
	await order.click();
	await page.getByRole('option', { name: /첫째/ }).click();
	await controls.save('setProps', () => button(page, '삭제').click(), async (tab, deck) => {
		expect(deck.segments[0].adjust).toEqual([whole, { ...own, at: '/items/0/name' }]);
		await expect(size(tab, '둘째')).toHaveCSS('font-size', '41px');
		await expect(size(tab, '셋째')).not.toHaveCSS('font-size', '41px');
	});
	const name = page.locator('[data-field="name"]');
	await controls.save('setProps', async () => {
		await expect(name).toHaveValue('둘째');
		await name.fill('새 이름');
		await name.press('Enter');
	}, async (tab, deck) => {
		expect(deck.segments[0].adjust).toEqual([whole, { at: '/items/0/name', text: '새 이름', size: 41 }]);
		await expect(size(tab, '새 이름')).toHaveCSS('font-size', '41px');
	});
	await controls.save('setProps', () => button(page, '삭제').click(), async (tab, deck) => {
		expect(deck.segments[0].adjust).toEqual([whole]);
		await expect(size(tab, '셋째')).not.toHaveCSS('font-size', '41px');
	});
});

test('장면을 바꾸면 새 장면에 없는 요소의 값을 빼고 그 수를 알린다', async ({ page, controls }) => {
	const title = { at: '/title', size: 44 };
	const original = await controls.open(async (deck) => {
		const dir = join(controls.repo.root, 'scenes/pan-board--card');
		await mkdir(dir, { recursive: true });
		await copyFile(join(HUB, 'examples/content/scenes/sample-card/Scene.svelte'), join(dir, 'Scene.svelte'));
		await writeFile(join(dir, 'scene.ts'), `
			import { defineScene, list, media, text } from '@presentation-hub/scene-kit';
			export default defineScene({
				id: 'pan-board--card', variantOf: 'pan-board', version: 1, kind: 'continuous',
				name: '제목 카드', continuable: true, beats: [0.2, 0.4, 0.6, 0.8, 1],
				props: { title: text({ label: '제목' }), steps: list(text({ label: '단계' })),
					clip: media({ label: '영상' }), caption: text({ label: '설명' }) }
			});
		`);
		for (const segment of deck.segments.filter(({ scene }) => scene === 'pan-board')) {
			segment.adjust = [title, { at: '1/1', tag: 'h2', move: [3, 0] }, { at: '1/2', tag: 'div', move: [0, 3] }];
		}
	});
	await controls.save('swapScene', async () => {
		await button(page, '구간 설정').click();
		await page.getByLabel('장면과 변형').click();
		await page.getByRole('option', { name: /제목 카드.*변형/ }).click();
		await button(page, '장면 교체').click();
		await expect(page.getByText('새 장면에 없는 요소에 적용한 값 2개를 뺐습니다.', { exact: true })).toBeVisible();
	}, async (_, deck) => {
		const swapped = deck.segments.filter(({ scene }) => scene === 'pan-board--card');
		expect(swapped.length).toBeGreaterThan(0);
		for (const { adjust } of swapped) expect(adjust).toEqual([title]);
	});
	await controls.save('undo', () => button(page, '되돌리기').click(), (_, deck) => {
		expect(deck).toEqual(original);
		return Promise.resolve();
	});
});

test('캔버스를 바꾸면 구간마다 만든 비율을 적고, 되돌리면 처음 파일이다', async ({ page, controls }) => {
	const original = await controls.open();
	await page.locator('[data-inspector]').getByText('덱 설정', { exact: true }).click();
	await controls.roundTrip('setCanvas', async () => {
		await page.getByLabel('캔버스').click();
		await page.getByRole('option', { name: '1280 × 800' }).click();
	}, (_, deck, changed) => {
		expect(deck.canvas.h).toBe(changed ? 800 : 720);
		expect(deck.segments.map(({ canvas }) => canvas)).toEqual(original.segments.map(() => changed ? original.canvas : undefined));
		return Promise.resolve();
	});
});
