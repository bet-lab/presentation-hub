/** 저장 검사는 빌더가 읽는 것이 그대로일 때만 앞선 빌더의 답을 다시 쓴다. 답을 다시 써도 내용 검사는 후보마다 한다. */
import { ChildProcess, execFile } from 'node:child_process';
import fs, { cp, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished, vi } from 'vitest';
import { validateWriteCandidate, withValidatedWriteCandidate } from '../../src/apps/hub-server/validate-write.server.ts';
import { builderInputs, repeatable, type BuildMemory } from '../../src/slices/stage-build/build-memory.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { deckJson } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

const run = promisify(execFile);
const deckFile = 'decks/book/deck.json';
const reasons = 'library/reasons.json';
const themeFile = 'themes/house/theme.css';
const segment = { id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '첫 장' }, beats: [] };
const deck = (title: string, theme = 'default') =>
	deckJson({ id: 'book', title, segments: [segment] }).replace('"theme": "default"', '"theme": "' + theme + '"');
const picture = deckJson({
	id: 'book', title: '그림',
	segments: [{ ...segment, scene: 'full-image', props: { image: 'media:' + 'a'.repeat(64), caption: '없는 그림' } }]
});
const liked = JSON.stringify({ v: 1, like: ['명료함'], dislike: [] });

async function repo() {
	const { dir, cleanup } = await tempDir('ph-build-memory-');
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		await cleanAll([cleanup]);
	});
	const root = join(dir, 'content');
	await mkdir(root);
	vi.stubEnv('TMPDIR', await mkdtemp(join(dir, 'checks-')));
	vi.stubEnv('pnpm_config_offline', 'true');
	const git = async (...args: string[]) => (await run('git', args, {
		cwd: root,
		env: {
			PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
			GIT_AUTHOR_NAME: 'Hub', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Hub', GIT_COMMITTER_EMAIL: 'test@example.com'
		}
	})).stdout.trim();
	await git('init', '-b', 'main');
	const put = async (path: string, data: string) => {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), data);
	};
	for (const file of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', file), join(root, file));
	const commit = async () => {
		await git('add', '-A');
		await git('commit', '-qm', '후보');
		return git('rev-parse', 'HEAD');
	};
	const spawn = vi.spyOn(ChildProcess.prototype as unknown as { spawn(o: { args?: string[] }): unknown }, 'spawn');
	const builds = () => spawn.mock.calls.filter(([{ args }]) => args?.some((arg) => arg.endsWith('/build/builder.js'))).length;
	const memory: BuildMemory = {};
	const issues: string[] = [];
	const input = (commit: string) => ({ hubRoot: HUB, contentRoot: root, commit, testResources: false });
	const save = async (oid: string) => {
		issues.length = 0;
		return validateWriteCandidate({ ...input(oid), memory, report: (issue) => { issues.push(issue); } });
	};
	return { root, put, commit, builds, memory, input, save, issues };
}

it('덱과 참고만 바꾼 후보는 빌더를 다시 띄우지 않고 내용 검사만 하며, 반영 검사는 늘 새로 빌드한다', async () => {
	const { put, commit, builds, input, save, issues } = await repo();
	await put(deckFile, deck('처음'));
	await put(themeFile, themeCss('house'));
	expect(await save(await commit()), issues.join()).toBe(true);
	expect(builds()).toBe(1);

	await put(deckFile, deck('둘째', 'house'));
	await put(reasons, liked);
	const good = await commit();
	expect(await save(good), issues.join()).toBe(true);
	expect(builds()).toBe(1);

	// 기억한 답으로도 이 후보의 덱·테마·참고를 그대로 거절한다.
	for (const [path, text, issue] of [
		[deckFile, deck('셋째', 'none'), '테마 none'], [deckFile, '{', 'deck.json'], [reasons, '{', 'reasons'],
		[deckFile, picture, '[media-missing]']
	] as const) {
		await put(path, text);
		expect(await save(await commit()), path).toBe(false);
		expect(issues.join()).toContain(issue);
		await put(deckFile, deck('둘째', 'house'));
		await put(reasons, liked);
	}
	expect(builds()).toBe(1);

	const use = vi.fn(async () => {});
	expect(await withValidatedWriteCandidate(input(good), use)).toBe(true);
	expect(use).toHaveBeenCalledOnce();
	expect(builds()).toBe(2);
}, 180_000);

it('빌더가 읽는 파일이 하나라도 다르면 새로 빌드하고, 테마 검사에 걸린 답은 기억하지 않는다', async () => {
	const { root, put, commit, builds, memory, save, issues } = await repo();
	await put(deckFile, deck('처음', 'house'));
	await put(themeFile, themeCss('house'));
	expect(await save(await commit()), issues.join()).toBe(true);
	expect(builds()).toBe(1);

	// 덱이 쓰는 테마를 지우면 기억한 목록으로 통과시키지 않는다.
	await rm(join(root, themeFile));
	expect(await save(await commit())).toBe(false);
	expect(issues.join()).toContain('테마 house');
	expect(builds()).toBe(2);

	await put(themeFile, '.theme-house { color: red }');
	const broken = await commit();
	const kept = memory.last;
	for (const count of [3, 4]) {
		expect(await save(broken)).toBe(false);
		expect(builds()).toBe(count);
	}
	expect(memory.last).toBe(kept);

	// 어느 검사가 읽는지 모르는 파일도 다시 빌드하는 쪽으로 가른다.
	await put(themeFile, themeCss('house'));
	await put('notes.md', '메모');
	expect(await save(await commit()), issues.join()).toBe(true);
	expect(builds()).toBe(5);

	const manifest: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	await put('package.json', JSON.stringify({ ...Object(manifest), description: '다른 선언' }));
	expect(await save(await commit()), issues.join()).toBe(true);
	expect(builds()).toBe(6);
}, 240_000);

it('허브의 파일이 바뀌면 새로 빌드하고, 빌드하는 동안 바뀐 답은 기억하지 않는다', async () => {
	const { put, commit, builds, memory, save, issues } = await repo();
	const lstat = fs.lstat;
	let version = () => 0;
	fs.lstat = (async (...args: Parameters<typeof lstat>) => {
		const info = await lstat(...args);
		if (args[0] === join(HUB, 'build/builder.js') && typeof info.mtimeMs === 'bigint') {
			Object.assign(info, { ctimeNs: BigInt(version()) });
		}
		return info;
	}) as typeof lstat;
	syncBuiltinESMExports();
	onTestFinished(() => {
		fs.lstat = lstat;
		syncBuiltinESMExports();
	});
	await put(deckFile, deck('처음'));
	const same = await commit();
	expect(await save(same), issues.join()).toBe(true);
	expect(await save(same), issues.join()).toBe(true);
	expect(builds()).toBe(1);

	const kept = memory.last;
	version = builds;
	expect(await save(same), issues.join()).toBe(true);
	expect(builds()).toBe(2);
	expect(memory.last).toBe(kept);
	expect(await save(same), issues.join()).toBe(true);
	expect(builds()).toBe(3);
}, 240_000);

it('패키지를 선언한 내용의 답은 기억하지 않는다', async () => {
	const { root, put, commit, memory, save, issues } = await repo();
	await put(deckFile, deck('처음'));
	expect(await save(await commit()), issues.join()).toBe(true);
	if (!memory.last) throw new Error('기억한 답이 없다');
	const { generation } = memory.last;
	expect(await repeatable(generation, root)).toBe(true);
	const manifest: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	await put('package.json', JSON.stringify({ ...Object(manifest), dependencies: { sample: '1.0.0' } }));
	expect(await repeatable(generation, root)).toBe(false);
}, 180_000);

it('장면이 있는 내용은 세대를 그려 보아야 하므로 저장마다 빌드한다', async () => {
	const { put, commit, builds, memory, save, issues } = await repo();
	await put(deckFile, deck('처음'));
	for (const file of ['scenes/sample-card/scene.ts', 'scenes/sample-card/Scene.svelte']) {
		await put(file, await readFile(join(HUB, 'examples/content', file), 'utf8'));
	}
	expect(await save(await commit()), issues.join()).toBe(true);
	await put(deckFile, deck('둘째'));
	expect(await save(await commit()), issues.join()).toBe(true);
	expect(builds()).toBe(2);
	expect(memory.last).toBeUndefined();
}, 180_000);

it('허브의 소스·빌더·설치·판과 내용의 다른 파일이 바뀌면 열쇠도 바뀐다', async () => {
	const { dir, cleanup } = await tempDir('ph-build-memory-hub-');
	onTestFinished(cleanup);
	const hub = join(dir, 'hub');
	const git = (...args: string[]) => run('git', ['-c', 'user.name=Hub', '-c', 'user.email=test@example.com', ...args], { cwd: hub });
	for (const [path, text] of [
		['src/scenes/a/scene.ts', 'a'], ['src/themes/default/theme.css', 'b'], ['build/builder.js', 'c'],
		['package.json', '{}'], ['pnpm-lock.yaml', ''], ['tsconfig.json', '{}'], ['node_modules/.modules.yaml', '']
	] as const) {
		await mkdir(dirname(join(hub, path)), { recursive: true });
		await writeFile(join(hub, path), text);
	}
	await git('init', '-q', '-b', 'main');
	await git('add', 'src', 'package.json');
	await git('commit', '-qm', '허브');
	const files = new Map([['themes/house/theme.css', '100644 1'], ['decks/book/deck.json', '100644 2']]);
	const first = await builderInputs(hub, files);
	expect(await builderInputs(hub, files)).toBe(first);
	expect(await builderInputs(hub, new Map([...files, ['decks/book/deck.json', '100644 3'], ['library/a.json', '100644 4']]))).toBe(first);

	const seen = new Set([first]);
	const add = (key: string, what: string) => {
		expect(seen.has(key), what).toBe(false);
		seen.add(key);
	};
	for (const next of [
		new Map([['themes/house/theme.css', '100644 9']]), new Map([['themes/house/theme.css', '100755 1']]),
		new Map([['themes/other/theme.css', '100644 1']]), new Map([...files, ['Decks/a', '100644 1']]), new Map([...files, ['decks', '100644 1']])
	]) add(await builderInputs(hub, next), JSON.stringify([...next]));

	const at = (path: string) => join(hub, path);
	const later = new Date(Date.now() + 5000);
	for (const change of [
		() => writeFile(at('src/scenes/a/scene.ts'), 'z'),
		() => writeFile(at('src/scenes/a/new.ts'), ''),
		() => rename(at('src/scenes/a/new.ts'), at('src/scenes/a/other.ts')),
		() => mkdir(at('src/themes/empty')),
		() => utimes(at('build/builder.js'), later, later),
		() => writeFile(at('pnpm-lock.yaml'), 'lock'),
		() => rm(at('tsconfig.json')),
		() => writeFile(at('node_modules/.modules.yaml'), 'installed'),
		() => git('commit', '-q', '--allow-empty', '-m', '다음 판')
	]) {
		await change();
		add(await builderInputs(hub, files), String(change));
	}
});
