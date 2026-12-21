/** 차례 8 허브와 실제 CLI로, 관리 실험에서 옛 테마를 옮겨 라이브에 반영한다. */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { themeCss } from '../helpers/theme.ts';

it('관리 작업 사본의 옛 테마만 채우고 다시 실행한 뒤 검사와 반영을 마친다', async () => {
	const repo = await contentRepo();
	try {
		const id = 'old';
		const branch = 'theme-migration';
		const path = join('themes', id);
		const legacy = '/* 원래 테마 */\n' + themeCss(id, '', ['--layout-title-top', '--chart-highlight-color'])
			.replace('--color-accent: #1d1d1f', '--color-accent: #ba8800');
		await mkdir(join(repo.root, path), { recursive: true });
		await writeFile(join(repo.root, path, 'theme.css'), legacy);
		await unlink(join(repo.root, 'scenes/sample-card/preview.json'));
		await putDeck(repo.root, 'legacy', deckJson({
			id: 'legacy', title: '기존 덱',
			segments: ['첫 장', '둘째 장'].map((title, i) => ({ id: 'part-' + i, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] }))
		}).replace('"theme": "default"', '"theme": "old"'));
		await repo.git('add', '--all');
		await repo.git('commit', '-m', '옛 테마');
		const home = dirname(repo.root);
		const hub = await startHub({
			content: repo.root,
			env: { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '2147483647' }
		});
		try {
			const command = (cwd: string, ...args: string[]) =>
				run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
			const fill = (cwd: string, theme: string, ...args: string[]) =>
				run('pnpm', ['-C', HUB, 'themes:fill', theme, '--server', hub.url, ...args], cwd);
			const tried = await command(home, 'try', branch);
			expect(tried.code, tried.output + hub.output()).toBe(0);
			const draft = join(repo.root + '.workspaces', branch);
			for (const [cwd, theme] of [[repo.root, id], [draft, '../old'], [draft, 'default'], [HUB, id]] as const) {
				const refused = await fill(cwd, theme);
				expect(refused.code, refused.output).toBe(1);
			}
			const checkedBefore = await fill(draft, id, '--check');
			expect(checkedBefore.code, checkedBefore.output).toBe(1);
			expect(checkedBefore.output).toContain('--chart-highlight-color');
			expect(await readFile(join(draft, path, 'theme.css'), 'utf8')).toBe(legacy);
			await expect(readFile(join(draft, path, 'tokens.ts'))).rejects.toHaveProperty('code', 'ENOENT');

			const first = await fill(draft, id);
			expect(first.code, first.output).toBe(0);
			const css = await readFile(join(draft, path, 'theme.css'), 'utf8');
			const tokens = await readFile(join(draft, path, 'tokens.ts'), 'utf8');
			expect(css.startsWith(legacy)).toBe(true);
			expect(tokens).toContain("'--chart-highlight-color': '#ba8800'");
			const second = await fill(draft, id);
			expect(second.code, second.output).toBe(0);
			expect(second.output).toContain('계약과 일치합니다');
			expect(await readFile(join(draft, path, 'theme.css'), 'utf8')).toBe(css);
			expect(await readFile(join(draft, path, 'tokens.ts'), 'utf8')).toBe(tokens);
			const checkedAfter = await fill(draft, id, '--check');
			expect(checkedAfter.code, checkedAfter.output).toBe(0);
			expect(await readFile(join(repo.root, path, 'theme.css'), 'utf8')).toBe(legacy);

			const checked = await command(draft, 'check');
			expect(checked.code, checked.output + hub.output()).toBe(0);
			const landed = await command(draft, 'land');
			expect(landed.code, landed.output + hub.output()).toBe(0);
			const live = (await repo.git('rev-parse', 'HEAD')).trim();
			expect(landed.output).toContain(live);
			expect(await readFile(join(repo.root, path, 'tokens.ts'), 'utf8')).toBe(tokens);
			expect(await readFile(join(repo.root, path, 'theme.css'), 'utf8')).toBe(css);
			await expect(readFile(join(repo.root, path, 'theme.json'))).rejects.toHaveProperty('code', 'ENOENT');
			const repeated = await command(draft, 'land');
			expect(repeated.code, repeated.output).toBe(0);
			expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(live);
			expect(await gitIn(draft)('status', '--porcelain')).toBe('');
			const page = await fetch(hub.url + '/decks/legacy/present');
			expect(page.status).toBe(200);
			expect(await page.text()).toContain('기존 덱');
			console.log([tried.output, first.output, second.output, checked.output, landed.output, repeated.output].join('\n'));
		} finally {
			await hub.close();
		}
	} finally {
		await repo.cleanup();
	}
});
