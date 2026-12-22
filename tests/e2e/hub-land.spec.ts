import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';

const book = (title: string) => deckJson({
	id: 'book', title, segments: [{ id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
});

const generation = (page: Page) => page.evaluate(() => JSON.parse(document.getElementById('ph-boot')?.textContent ?? '{}').generation);

test('hub land 뒤 목록은 새 세대를 한 번 읽고 열린 발표는 원래 장면과 덱을 유지한다', async ({ page, context }, info) => {
	info.setTimeout(150_000);
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		await putDeck(repo.root, 'book', book('앞 제목'));
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '첫 장면');
		const draft = await repo.addWorktree('draft', 'draft');
		await putDeck(draft, 'book', book('뒤 제목'));
		const scene = join(draft, 'scenes/sample-card/Scene.svelte');
		await writeFile(scene, (await readFile(scene, 'utf8')).replace('<h2>{title}', '<h2>새 장면 {title}'));
		await gitIn(draft)('add', '-A');
		await gitIn(draft)('commit', '-qm', '제목과 장면');
		const home = dirname(repo.root);
		hub = await startHub({ content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true' } });
		const present = hub.url + '/decks/book/present';
		const opened = await context.newPage();
		await opened.goto(present);
		await expect(opened.getByRole('heading', { name: '앞 제목' })).toBeVisible();
		const first = await generation(opened);
		expect(first).toMatch(/^[a-f0-9]{16}$/);

		await page.goto(hub.url + '/decks?view=table');
		const list = page.getByTestId('deck-list');
		const row = page.locator('[data-deck-id="book"]');
		await expect(list).toHaveAttribute('data-generation', first);
		await expect(row).toContainText('앞 제목');
		let requests = 0;
		page.on('request', (r) => {
			if (new URL(r.url()).pathname === '/decks.json') requests++;
		});
		const landed = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'land'], draft);
		expect(landed.code, landed.output + hub.output()).toBe(0);
		await expect(row).toContainText('뒤 제목');
		await expect(list).not.toHaveAttribute('data-generation', first);
		const next = await context.newPage();
		await next.goto(present);
		await expect(next.getByRole('heading', { name: '새 장면 뒤 제목' })).toBeVisible();
		await expect(list).toHaveAttribute('data-generation', await generation(next));
		expect(await generation(opened)).toBe(first);
		await expect(opened.getByRole('heading', { name: '앞 제목' })).toBeVisible();
		expect(requests).toBe(1);
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});
