// 같은 플레이어 문서에 남는 두 장면의 층 이름과 순서는 서로 독립이어야 한다.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { copyFixtureContent } from '../helpers/content.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { editScene } from '../helpers/hub-commands.ts';
import { startHub } from '../helpers/hub.ts';

test('이름이 같은 층의 차례를 Svelte와 CSS 파일에서 반대로 정해도 장면마다 제 차례를 따른다', async ({ page }) => {
	test.setTimeout(120_000);
	const content = await copyFixtureContent();
	try {
		const scenes = ['sample-card', 'lerp-card'];
		const segments = scenes.map((scene, i) => ({
			id: 'card-' + i, scene, sceneVersion: 1, seed: 1, props: { title: scene }, beats: []
		}));
		await putDeck(content.root, 'layers', deckJson({ id: 'layers', title: '층의 차례', segments }));
		// 블록의 차례는 두 장면이 같다. 앞의 순서 선언만 다르다.
		const blocks = '@layer base { .card { margin-left: 11px; } } @layer top { .card { margin-left: 22px; } }';
		await editScene(content.root, 'sample-card/Scene.svelte', (source) =>
			source.replace('<style>', '<style>\n@layer base, top;\n' + blocks)
		);
		await writeFile(join(content.root, 'scenes/lerp-card/layers.css'), '@layer top, base;\n' + blocks.replaceAll('.card', '.second-card'));
		await editScene(content.root, 'lerp-card/Scene.svelte', (source) =>
			source.replace('class="card"', 'class="card second-card"').replace('</script>', "import './layers.css';\n</script>")
		);
		const hub = await startHub({ content: content.root });
		try {
			await page.goto(hub.url + '/decks/layers/present');
			await page.evaluate(() => window.__deck.ready());
			const card = page.locator('.ph-stage:not([inert]) .card');
			await expect(card).toHaveText('sample-card');
			await expect(card).toHaveCSS('margin-left', '22px');
			await page.keyboard.press('ArrowRight');
			await expect(card).toHaveText('lerp-card');
			await expect(card).toHaveCSS('margin-left', '11px');
			await page.keyboard.press('ArrowLeft');
			await expect(card).toHaveText('sample-card');
			await expect(card).toHaveCSS('margin-left', '22px');
		} finally {
			await hub.close();
		}
	} finally {
		await content.cleanup();
	}
});
