import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';
import { bake, ready } from '../helpers/baked-deck.ts';
import { experiment } from '../helpers/library-e2e.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { pixelChange } from '../helpers/png.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const chart: SegmentJson = {
	id: 'chart', scene: 'chart', sceneVersion: 1, seed: 1,
	props: { title: '계절별 측정값', form: 'bar', categories: ['봄', '여름'], series: [], values: [[13, 24]] }, beats: []
};
const image: SegmentJson = {
	id: 'image', scene: 'full-image', sceneVersion: 1, seed: 2,
	props: { caption: '한 칸에서 시작한 무늬', image: 'media:fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946' }, beats: []
};
const broken = { ...chart, id: 'broken', props: { ...chart.props, title: '관측 기록', extra: '지우면 안 되는 값' } };
const future = { ...chart, id: 'future', sceneVersion: 99 };
function prepare(deck: DeckJson) {
	deck.title = '계절과 무늬';
	deck.segments = [chart, image];
}
const one = (page: Page) => button(page, '새 판으로 옮기기');
const all = (page: Page) => button(page, '이전 판 2장 모두 옮기기');
const picture = (page: Page) => stage(page).screenshot({ animations: 'disabled' });
/** 줄여 그린 무대는 다시 열 때마다 글자의 가장자리가 한두 단계 달리 합성된다. 그만큼만 봐주고 모양이나 자리가 달라진 것은 잡는다 */
const same = (a: Buffer, b: Buffer) => expect(pixelChange(a, b).channel).toBeLessThanOrEqual(4);

test('한 장만 옮기고 되돌리면 원문이 돌아온다. 새 판과 쓰지 않는 버전은 건드리지 않는다', async ({ page, controls }) => {
	const original = await controls.open((deck) => {
		prepare(deck);
		deck.segments = [{ ...chart, takes: [
			{ id: 'a', name: '봄', use: true },
			{ id: 'b', name: '여름', scene: chart.scene, sceneVersion: 1, seed: 1, props: chart.props, beats: [] }
		] }, image, future];
	});
	await expect(one(page)).toBeEnabled();
	await expect(all(page)).toBeVisible();
	await controls.roundTrip('migrateScenes', () => one(page).click(), async (tab, deck, changed) => {
		expect(deck.segments[0].sceneVersion).toBe(changed ? 4 : 1);
		expect(deck.segments[0].takes).toEqual(original.segments[0].takes);
		expect(deck.segments.slice(1)).toEqual([image, future]);
		if (changed) {
			await expect(tab.getByRole('textbox', { name: '제목', exact: true })).toHaveValue('계절별 측정값');
			await select(tab, 'future');
			await expect(one(tab)).toHaveCount(0);
		} else await expect(one(tab)).toBeVisible();
	});
});

test('쓰지 않던 이전 판을 골라 쓰면 그때 옮길 수 있다', async ({ page, controls }) => {
	await controls.open((deck) => {
		prepare(deck);
		deck.segments = [{
			...image, sceneVersion: 3, props: { ...image.props, fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 },
			takes: [{ id: 'a', name: '그림', use: true }, { ...chart, id: 'b', name: '차트' }]
		}];
	});
	await expect(one(page)).toHaveCount(0);
	await page.locator('[data-takes] [data-take="b"]').click();
	await controls.save('useTake', () => button(page, '이걸로 쓰기').click(), async (tab, deck) => {
		expect(deck.segments[0].sceneVersion).toBe(1);
		await expect(one(tab)).toBeEnabled();
	});
});

test('내보내기에서 해당 장을 열고 모두 옮겨도 두 그림이 같다. HTML과 ZIP을 열고 한 번에 되돌린다', async ({ page, controls }) => {
	await controls.open(prepare);
	const list = await page.context().newPage();
	await list.goto(controls.hub?.url + '/decks');
	await (await deckMenuItem(list, '계절과 무늬', '내보내기…')).click();
	const dialog = list.getByRole('dialog', { name: '내보내기' });
	await expect(dialog.getByRole('link', { name: '1번 · 계절별 측정값' })).toBeVisible();
	await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
	await expect(dialog.getByRole('link', { name: '1번 · 계절별 측정값' })).toHaveCount(0);
	await dialog.getByRole('radio', { name: 'ZIP', exact: true }).check();
	await expect(button(dialog, '받기')).toBeDisabled();
	await dialog.getByRole('link', { name: '2번 · 한 칸에서 시작한 무늬' }).click();
	await expect(list.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', 'image', { timeout: 30_000 });
	await expect(one(list)).toBeVisible();
	await list.close();
	const before = await picture(page);
	await select(page, 'image');
	const second = await picture(page);
	await all(page).click();
	// 닫히는 동안에도 제목의 장 수가 바뀌지 않는다
	await page.getByRole('dialog').evaluate((dialog) => {
		const title = () => dialog.querySelector('[data-slot="dialog-title"]')?.textContent ?? '';
		const seen = [title()];
		Object.assign(window, { migrationTitles: seen });
		new MutationObserver(() => seen.push(title())).observe(dialog, { childList: true, characterData: true, subtree: true });
	});
	await button(page, '취소').click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(await page.evaluate(() => [...new Set((window as unknown as { migrationTitles: string[] }).migrationTitles)]))
		.toEqual(['슬라이드 2장을 새 판으로 옮길까요?']);
	await controls.unchanged();
	await controls.roundTrip('migrateScenes', async () => {
		await all(page).click();
		await button(page, '2장 옮기기').click();
	}, async (tab, deck, changed) => {
		if (!changed) return;
		expect(deck.segments[0]).toMatchObject({ sceneVersion: 4, props: { legendPlace: 'top', showValues: false } });
		expect(deck.segments[1]).toMatchObject({ sceneVersion: 3, props: { fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } });
		same(await picture(tab), before);
		await select(tab, 'image');
		same(await picture(tab), second);
		for (const mode of ['inline', 'folder'] as const) {
			const file = await bake(join(dirname(controls.repo.root), mode), 'demo', mode, controls.repo.root);
			await tab.goto(file.url);
			await ready(tab);
			await expect(tab.getByText('계절별 측정값').first()).toBeVisible();
		}
	});
});

test('새 판에 없는 칸은 보존하고 옮긴 장과 남은 장을 함께 알린다', async ({ page, controls }) => {
	await controls.open((deck) => {
		prepare(deck);
		deck.segments = [chart, broken];
	});
	await controls.roundTrip('migrateScenes', async () => {
		await all(page).click();
		await button(page, '2장 옮기기').click();
		const result = page.locator('[data-migration-result]');
		await expect(result).toContainText('1번 · 계절별 측정값');
		await expect(result).toContainText('2번 · 관측 기록');
		await select(page, 'broken');
		await expect(result).toContainText('새 판에는 ‘extra’ 칸이 없습니다.');
	}, async (_tab, deck, changed) => {
		expect(deck.segments[0].sceneVersion).toBe(changed ? 4 : 1);
		expect(deck.segments[1]).toEqual(broken);
	});
	await expect(page.locator('[data-migration-result]')).toHaveCount(0);
	await select(page, 'broken');
	await one(page).click();
	await expect(page.locator('[data-migration-result]')).toContainText('새 판에는 ‘extra’ 칸이 없습니다.');
	await controls.unchanged();
});

test('사이에 다른 장이 있어도 이어진 두 장만 확인하고 함께 옮긴다', async ({ page, controls }) => {
	await controls.open((deck) => {
		prepare(deck);
		deck.segments = [{ ...chart, part: 'pair' }, image, { ...chart, id: 'last', part: 'pair' }];
	});
	await expect(one(page)).toHaveCount(0);
	await expect(button(page, '이전 판 3장 모두 옮기기')).toBeVisible();
	await button(page, '이어진 2장 함께 옮기기').click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('listitem')).toHaveText(['1번 · 계절별 측정값', '3번 · 계절별 측정값']);
	await expect(dialog).toContainText('이어진 2장');
	await controls.roundTrip('migrateScenes', () => button(page, '2장 옮기기').click(), async (_tab, deck, changed) => {
		expect(deck.segments.map((row) => row.sceneVersion)).toEqual(changed ? [4, 1, 4] : [1, 1, 1]);
		expect(deck.segments[0].props).toEqual(deck.segments[2].props);
	});
});

test('실험에서 이전 판 덱의 그림 주소에도 세대와 그림 차례를 싣는다', async ({ page, controls }) => {
	await controls.open(prepare);
	if (!controls.hub) throw new Error();
	const space = await experiment(controls.hub, controls.repo, 'lab');
	const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/lab/decks/demo/thumbnails/0');
	await page.goto(space.url + '/decks');
	const query = new URL((await asked).url()).searchParams;
	expect(query.get('generation')).toBeTruthy();
	expect(query.get('revision')).toMatch(/^\d+$/);
	expect(query.has('input')).toBe(false);
});
