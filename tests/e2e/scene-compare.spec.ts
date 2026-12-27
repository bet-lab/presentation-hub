import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ARRIVALS, SCENE, TITLE } from '../fixtures/free-layout/decks.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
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
	// 원본에 없는 칸이 꼭 있어야 하는 변형이다. 원본의 미리보기로는 그릴 수 없다
	const apart = join(root, 'scenes', 'sample-card--apart');
	await cp(variant, apart, { recursive: true });
	await writeFile(join(apart, 'scene.ts'), (await readFile(join(variant, 'scene.ts'), 'utf8'))
		.replace("id: 'sample-card--wide'", "id: 'sample-card--apart'").replace("name: '넓은 카드'", "name: '따로 선 카드'")
		.replace('title: ', "lead: text({ label: '앞글' }), title: "));
	await writeFile(join(apart, 'preview.json'), JSON.stringify({ lead: '앞글', title: '혼자 서는 제목' }));
}

test('자유 배치 상자의 등장 번호가 비교 중에는 원본을 따르고 단독 보기에서는 변형을 따른다', async ({ page }) => {
	test.setTimeout(90_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		const id = 'free-layout--early';
		const variant = join(content.root, 'scenes', id);
		await cp(join(HUB, 'src/scenes', SCENE), variant, { recursive: true });
		const definition = join(variant, 'scene.ts');
		await writeFile(definition, (await readFile(definition, 'utf8'))
			.replace("id: 'free-layout',", `id: '${id}', variantOf: '${SCENE}',`)
			.replace("name: '자유 배치'", "name: '이른 등장'")
			.replace('[0.17, 0.83, 1]', '[0.4, 0.6, 1]'));
		const preview = join(variant, 'preview.json');
		await writeFile(preview, (await readFile(preview, 'utf8')).replace(TITLE, '두 번째 무늬'));
		hub = await startHub({ content: content.root });
		await page.goto(hub.url + '/scenes?scene=' + id);
		const frames = page.getByTestId('scene-player');
		const pair = [frames.first(), frames.nth(1)];
		await expect(frames.nth(1)).toHaveAttribute('data-mounted', id, { timeout: 45_000 });
		for (const frame of pair) await expect(frame.contentFrame().locator('h1')).toHaveText(TITLE);

		const slider = page.getByRole('slider', { name: '진행도' });
		await slider.press('End');
		for (let i = 0; i < 17; i++) await slider.press('ArrowLeft');
		for (const frame of pair) {
			await expect(frame).toHaveAttribute('data-progress', '0.83');
			await expect(frame.contentFrame().getByText(ARRIVALS[1])).toBeVisible();
		}
		await slider.press('ArrowLeft');
		for (const frame of pair) {
			await expect(frame).toHaveAttribute('data-progress', '0.82');
			await expect(frame.contentFrame().getByText(ARRIVALS[1])).toBeHidden();
			await expect(frame.contentFrame().getByText(ARRIVALS[0])).toBeVisible();
		}

		await page.getByRole('button', { name: '변형만 열기' }).click();
		await expect(frames).toHaveCount(1);
		await expect(frames.contentFrame().locator('h1')).toHaveText('두 번째 무늬');
		await slider.press('End');
		for (let i = 0; i < 18; i++) await slider.press('ArrowLeft');
		await expect(frames).toHaveAttribute('data-progress', '0.82');
		await expect(frames.contentFrame().getByText(ARRIVALS[1])).toBeVisible();
	} finally {
		await cleanAll([async () => hub?.close(), content.cleanup]);
	}
});

test('작업 공간에서 원본과 변형의 입력을 맞추고, 문서를 다시 올리지 않고 함께 훑는다', async ({ page }) => {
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
		await expect(family.getByText('버전 3개', { exact: true })).toBeVisible();
		await expect(family.locator('[data-scene-key]')).toHaveText(['sample-card', 'sample-card--apart', 'sample-card--wide']);
		await family.getByRole('button', { name: /넓은 카드/ }).click();
		await expect(page).toHaveURL(url + '--wide');
		await expect(page.locator('iframe')).toHaveCount(2);
		await expect(second).toHaveAttribute('data-mounted', 'sample-card--wide');
		await expect(page.locator('[data-beat="0.2"]')).toHaveCount(1);
		await expect(page.locator('[data-beat="0.7"]')).toHaveCount(0);

		const covers = page.locator('[data-slot="covered-frame-cover"]');
		await expect(covers).toHaveCount(2);
		for (const [label, frame] of [['원본', first], ['변형', second]] as const) {
			await expect(page.locator(`[data-preview="${label}"] strong`)).toHaveText(label);
			await expect(frame.contentFrame().locator('h2')).toHaveText('에너지와 공간');
			await expect(frame).toHaveJSProperty('inert', true);
			// 무대는 입력을 받지 않는다. 문서가 다시 올라오지 않았는지 볼 상태만 바로 남긴다
			await frame.contentFrame().locator('button').dispatchEvent('click');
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
		await expect(page.locator('[data-preview] strong')).toHaveCount(0);
		await expect(page.locator('[data-beat="0.7"]')).toHaveCount(1);
		await page.getByRole('button', { name: '비교로 돌아가기' }).click();
		await expect(second.contentFrame().locator('h2')).toHaveText('에너지와 공간');
		await page.locator('a[data-shell-item="decks"]:visible').first().click();
		await expect(page).toHaveURL(hub.url + '/w/compare/decks', { timeout: 30_000 });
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

		// 원본의 입력을 받지 않는 변형을 골라도 고른 그 장면이 자기 입력으로 보인다
		await family.getByRole('button', { name: /따로 선 카드/ }).click();
		await expect(first).toHaveAttribute('data-mounted', 'sample-card--apart');
		await expect(first.contentFrame().locator('h2')).toHaveText('혼자 서는 제목');
		await expect(frames).toHaveCount(1);
		await expect(page.getByText('원본과 나란히 볼 수 없어 이 슬라이드만 보입니다.')).toBeVisible();
		await expect(page.getByRole('button', { name: '변형만 열기' })).toHaveCount(0);
		await page.getByRole('button', { name: '원본만 열기' }).click();
		await expect(page).toHaveURL(url);
	} finally {
		await cleanAll([async () => hub?.close(), repo.cleanup]);
	}
});
