import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 시험용 작업 공간에서만 움직이는 장면을 만든다. 단추의 횟수로 다시 올리는 것과 갱신을 구별한다.
const body = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { props, progress, time, seed }: SceneInput = $props();
	let count = $state(0);
</script>
<article data-progress={progress} data-time={time} data-seed={seed}>
	<h2 style:transform="translateX({progress * 200}px)">{props.title}</h2>
	<button onclick={() => count++}>선택 {count}</button>
</article>`;

async function makePair(root: string) {
	const original = join(root, 'scenes', 'sample-card');
	const variant = join(root, 'scenes', 'sample-card--wide');
	await mkdir(variant);
	const definition = await readFile(join(original, 'scene.ts'), 'utf8');
	await writeFile(join(original, 'scene.ts'), definition.replace('version: 1,', 'version: 1, beats: [0.2, 1],'));
	await writeFile(join(original, 'Scene.svelte'), body);
	await writeFile(join(variant, 'scene.ts'), definition
		.replace("id: 'sample-card',", "id: 'sample-card--wide', variantOf: 'sample-card', beats: [0.7, 1],")
		.replace("name: '카드'", "name: '넓은 카드'"));
	await writeFile(join(variant, 'Scene.svelte'), body);
	await writeFile(join(variant, 'preview.json'), JSON.stringify({ title: '다른 제목' }));
}

test('작업 공간에서 원본과 변형의 입력을 맞추고, 각자 조작한 상태를 유지하며 함께 훑는다', async ({ page }) => {
	test.setTimeout(120_000);
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		await makePair(await repo.addWorktree('compare', 'compare'));
		hub = await startHub({ content: repo.root });
		const url = hub.url + '/w/compare/scenes?scene=sample-card';
		await page.goto(url);
		const frames = page.getByTestId('scene-player');
		const first = frames.first();
		const second = frames.nth(1);
		await expect(first).toHaveAttribute('data-mounted', 'sample-card', { timeout: 45_000 });
		const family = page.locator('[data-family="sample-card"]');
		await expect(family.locator('[data-scene-key]')).toHaveText(['sample-card', 'sample-card--wide']);
		await family.getByRole('button', { name: /넓은 카드/ }).click();
		await expect(page).toHaveURL(url + '--wide');
		await expect(page.locator('iframe')).toHaveCount(2);
		await expect(second).toHaveAttribute('data-mounted', 'sample-card--wide');
		await expect(page.locator('[data-beat="0.2"]')).toHaveCount(1);
		await expect(page.locator('[data-beat="0.7"]')).toHaveCount(0);

		const covers = page.locator('[data-slot="covered-frame-cover"]');
		await expect(covers).toHaveCount(2);
		for (const [label, frame] of [['원본', first], ['변형', second]] as const) {
			await expect(frame.contentFrame().locator('h2')).toHaveText('에너지와 공간');
			const direct = page.getByRole('button', { name: label + ' 직접 조작' });
			await direct.click();
			await expect(covers).toHaveCount(1);
			await expect(frame).not.toHaveAttribute('inert');
			await frame.contentFrame().getByRole('button').click();
			await page.keyboard.press('Escape');
			await expect(direct).toBeFocused();
			await expect(covers).toHaveCount(2);
		}
		const before = await page.evaluate(() => history.length);
		const slider = page.getByRole('slider', { name: '진행도' });
		await slider.press('End');
		await slider.press('ArrowLeft');
		for (const frame of [first, second]) {
			const card = frame.contentFrame().locator('article');
			await expect(card).toHaveAttribute('data-progress', '0.99');
			await expect(card).toHaveAttribute('data-time', '0');
			await expect(card).toHaveAttribute('data-seed', '0');
			await expect(card.locator('button')).toHaveText('선택 1');
		}
		await slider.press('Home');
		await expect(second).toHaveAttribute('data-progress', '0');
		expect(await page.evaluate(() => history.length)).toBe(before);

		await page.getByRole('button', { name: '변형만 열기' }).click();
		await expect(frames).toHaveCount(1);
		await expect(first.contentFrame().locator('h2')).toHaveText('다른 제목');
		await expect(page.locator('[data-beat="0.7"]')).toHaveCount(1);
		await page.getByRole('button', { name: '비교로 돌아가기' }).click();
		await expect(second.contentFrame().locator('h2')).toHaveText('에너지와 공간');
		await page.locator('a[data-shell-item="decks"]:visible').first().click();
		await expect(page).toHaveURL(hub.url + '/w/compare/decks');
		await page.goBack();
		await expect(page).toHaveURL(url + '--wide');
		await expect(second).toHaveAttribute('data-mounted', 'sample-card--wide');
		await page.reload();
		await expect(second).toHaveAttribute('data-mounted', 'sample-card--wide');
		await page.getByRole('button', { name: '원본만 열기' }).click();
		await expect(page).toHaveURL(url);
		await expect(page.getByRole('heading', { name: '카드', exact: true })).toBeFocused();
		await expect(frames).toHaveCount(1);
		await expect(first).toHaveAttribute('data-mounted', 'sample-card');
	} finally {
		await cleanAll([async () => hub?.close(), repo.cleanup]);
	}
});
