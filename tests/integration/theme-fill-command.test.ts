/** 차례 8 허브와 실제 CLI로, 관리 실험에서 옛 테마를 옮겨 라이브에 반영한다. */
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { themeCss } from '../helpers/theme.ts';

/** 실제 파일 연산 직후 CLI 자식에서만 다른 편집을 끼워 넣는다. */
function fillWithEdit(cwd: string, server: string, target: string, text: string, afterInstall = false) {
	const hook = `
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		process.env.INIT_CWD = process.cwd();
		const edit = () => fs.writeFileSync(${JSON.stringify(target)}, ${JSON.stringify(text)});
		if (${afterInstall}) {
			const link = fs.linkSync;
			fs.linkSync = (from, to) => {
				link(from, to);
				if (to === ${JSON.stringify(join(cwd, 'themes/paper-register/tokens.ts'))}) edit();
			};
		} else {
			const read = fs.readFileSync;
			fs.readFileSync = (file, options) => {
				const bytes = read(file, options);
				if (file instanceof URL && file.pathname.endsWith('/src/themes/default/theme.css')) edit();
				return bytes;
			};
		}
		syncBuiltinESMExports();
	`;
	return run(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(hook),
		join(HUB, 'scripts/themes/fill.ts'), 'paper-register', '--server', server], cwd);
}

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

it('토큰만 생성할 때 원본 CSS와 없던 토큰의 새 판을 보존하고 최신 CSS로 재시도한다', async () => {
	const repo = await contentRepo();
	try {
		const home = dirname(repo.root);
		const branch = 'theme-fill-race';
		const hub = await startHub({
			content: repo.root,
			env: { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '2147483647' }
		});
		try {
			const tried = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'try', branch], home);
			expect(tried.code, tried.output + hub.output()).toBe(0);
			const draft = join(repo.root + '.workspaces', branch);
			const folder = join(draft, 'themes/paper-register');
			const css = join(folder, 'theme.css');
			const tokens = join(folder, 'tokens.ts');
			const before = await readFile(css, 'utf8');
			const edited = before.replace('--color-accent: #953427;', '--color-accent: #123456;');
			expect(edited).not.toBe(before);
			const originalListing = (await readdir(folder)).sort();
			const git = gitIn(draft);
			const head = await git('rev-parse', 'HEAD');

			await unlink(tokens);
			for (const afterInstall of [false, true]) {
				await writeFile(css, before);
				const collided = await fillWithEdit(draft, hub.url, css, edited, afterInstall);
				const generated = await readFile(tokens, 'utf8').catch((error: unknown) => {
					if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
					throw error;
				});
				console.log({ afterInstall, result: collided.code, diagnostic: collided.output.trim(),
					css: (await readFile(css, 'utf8')).match(/--color-accent: [^;]+;/)?.[0],
					token: generated?.match(/'--color-accent': '[^']+'/)?.[0] });
				expect(collided.code, collided.output).toBe(1);
				expect(collided.output).toContain('파일이 바뀌었습니다.');
				expect(collided.output).toContain(css);
				expect(await readFile(css, 'utf8')).toBe(edited);
				expect(generated).toBeNull();
				expect((await readdir(folder)).sort()).toEqual(originalListing.filter((name) => name !== 'tokens.ts'));
				expect(await git('rev-parse', 'HEAD')).toBe(head);
			}

			const externalText = '// 편집 중인 다른 파일\n';
			const appeared = await fillWithEdit(draft, hub.url, tokens, externalText);
			expect(appeared.code, appeared.output).toBe(1);
			expect(appeared.output).toContain(tokens);
			expect(await readFile(tokens, 'utf8')).toBe(externalText);
			expect(await readFile(css, 'utf8')).toBe(edited);
			expect((await readdir(folder)).sort()).toEqual(originalListing);
			await unlink(tokens);

			const fill = (check: boolean) => run('pnpm', ['-C', HUB, 'themes:fill', 'paper-register', '--server', hub.url,
				...(check ? ['--check'] : [])], draft);
			const retried = await fill(false);
			expect(retried.code, retried.output).toBe(0);
			const stored = await readFile(tokens, 'utf8');
			expect(stored).toContain("'--color-accent': '#123456'");
			expect(await readFile(css, 'utf8')).toBe(edited);
			const checked = await fill(true);
			expect(checked.code, checked.output).toBe(0);
			expect(await readFile(tokens, 'utf8')).toBe(stored);
			expect(await git('rev-parse', 'HEAD')).toBe(head);
			console.log({ retry: retried.output.trim(), check: checked.output.trim() });
		} finally {
			await hub.close();
		}
	} finally {
		await repo.cleanup();
	}
});

it('두 공개 예제의 --check를 반복해도 성공하고 파일이 그대로다', async () => {
	const repo = await contentRepo();
	try {
		const home = dirname(repo.root);
		const branch = 'theme-fill-examples';
		const hub = await startHub({
			content: repo.root,
			env: { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '2147483647' }
		});
		try {
			const tried = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'try', branch], home);
			expect(tried.code, tried.output + hub.output()).toBe(0);
			const draft = join(repo.root + '.workspaces', branch);
			const git = gitIn(draft);
			const head = await git('rev-parse', 'HEAD');
			for (const id of ['paper-register', 'night-field']) {
				const paths = ['theme.css', 'tokens.ts'].map((file) => join(draft, 'themes', id, file));
				const before = await Promise.all(paths.map((path) => stat(path, { bigint: true })));
				for (const args of [['--check'], [], ['--check']]) {
					const result = await run('pnpm', ['-C', HUB, 'themes:fill', id, '--server', hub.url, ...args], draft);
					expect(result.code, result.output).toBe(0);
					expect(result.output).toContain('계약과 일치합니다.');
					console.log({ id, check: args.length > 0, result: result.code });
				}
				const after = await Promise.all(paths.map((path) => stat(path, { bigint: true })));
				expect(after.map(({ ino, mtimeNs }) => ({ ino, mtimeNs }))).toEqual(before.map(({ ino, mtimeNs }) => ({ ino, mtimeNs })));
			}
			expect(await git('status', '--porcelain')).toBe('');
			expect(await git('rev-parse', 'HEAD')).toBe(head);
		} finally {
			await hub.close();
		}
	} finally {
		await repo.cleanup();
	}
});
