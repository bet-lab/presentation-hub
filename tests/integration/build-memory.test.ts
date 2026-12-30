/** 저장 검사는 빌더가 읽는 것이 그대로일 때만 앞선 빌더의 답을 다시 쓴다. 답을 다시 써도 덱·테마·매체 검사는 후보마다 한다. */
import { ChildProcess, execFile } from 'node:child_process';
import fs, { chmod, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished, vi } from 'vitest';
import { prepareWriteAnswer, validateWriteCandidate, withValidatedWriteCandidate } from '../../src/apps/hub-server/validate-write.server.ts';
import {
	builderInputs, committedFiles, lockedPackages, othersBuild, recall, remember, sameInputs, sharedBuild, type BuildMemory
} from '../../src/slices/stage-build/build-memory.server.ts';
import { withLaps } from '../../src/platform/laps.server.ts';
import { typesStayInScenes } from '../../src/slices/stage-build/type-inputs.server.ts';
import { FIXTURE_CONTENT, HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { deckJson } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

const run = promisify(execFile);
const deckFile = 'decks/book/deck.json';
const reasons = 'library/reasons.json';
const themeFile = 'themes/house/theme.css';
const sceneFile = 'scenes/sample-card/scene.ts';
const segment = { id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '첫 장' }, beats: [] };
const deck = (title: string, theme = 'default') =>
	deckJson({ id: 'book', title, segments: [segment] }).replace('"theme": "default"', '"theme": "' + theme + '"');
const picture = deckJson({
	id: 'book', title: '그림',
	segments: [{ ...segment, scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + 'a'.repeat(64), caption: '없는 그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }]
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
	const started = (part: string) => spawn.mock.calls.filter(([{ args }]) => args?.some((arg) => arg.includes(part))).length;
	const builds = () => started('/build/builder.js');
	const types = () => started('svelte-check');
	const memory: BuildMemory = new Map();
	const issues: string[] = [];
	const input = (commit: string) => ({ hubRoot: HUB, contentRoot: root, commit, testResources: false });
	const save = async (oid: string) => {
		issues.length = 0;
		return validateWriteCandidate({ ...input(oid), memory, report: (issue) => { issues.push(issue); } });
	};
	return { root, git, put, commit, builds, types, memory, input, save, issues };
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
		[deckFile, deck('셋째', 'none'), '테마 none'], [deckFile, '{', '덱 book · JSON'], [reasons, '{', 'reasons'],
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

it('미리 지어 두면 첫 저장도 빌더를 다시 띄우지 않고, 틀린 덱은 그대로 거절한다', async () => {
	const { put, commit, builds, memory, input } = await repo();
	await put(deckFile, deck('처음'));
	await prepareWriteAnswer({ ...input(await commit()), memory });
	expect(builds()).toBe(1);
	await put(deckFile, deck('첫 저장'));
	expect(await validateWriteCandidate({ ...input(await commit()), memory })).toBe(true);
	await put(deckFile, deck('틀린 저장', 'none'));
	expect(await validateWriteCandidate({ ...input(await commit()), memory })).toBe(false);
	expect(builds()).toBe(1);
}, 180_000);

it('미리 짓는 동안 들어온 저장은 그 빌드를 기다린 시간과 버전을 대조한 시간을 나눠 적고, 기다리지 않은 저장은 대조한 시간만 적는다', async () => {
	const { put, commit, builds, memory, input } = await repo();
	const timed = async (oid: string) => {
		let steps = '';
		const saved = await withLaps(() => validateWriteCandidate({ ...input(oid), memory }), (_, all) => { steps = all; });
		expect(saved).toBe(true);
		return Object.fromEntries(steps.split(', ').map((step) => step.split(' ')));
	};
	await put(deckFile, deck('처음'));
	const preparing = prepareWriteAnswer({ ...input(await commit()), memory });
	await vi.waitFor(() => { expect(builds()).toBe(1); }, { timeout: 60_000, interval: 5 });
	await put(deckFile, deck('첫 저장'));
	const waited = await timed(await commit());
	await preparing;
	expect(builds()).toBe(1);
	expect(Number(waited['other-build'])).toBeGreaterThan(0);
	expect(waited).toHaveProperty('pins');
	// 두 시간은 checkout에 든 것이다
	expect(Number(waited.checkout)).toBeGreaterThanOrEqual(Number(waited['other-build']));

	await put(deckFile, deck('이어진 저장'));
	const later = await timed(await commit());
	expect(later).not.toHaveProperty('other-build');
	expect(later).toHaveProperty('pins');
}, 180_000);

it('최종본을 보관하거나 지운 뒤의 저장은 빌더와 타입 검사를 다시 띄우지 않고, 검사할 사본에도 최종본을 꺼내지 않는다', async () => {
	const { root, put, commit, builds, types, input, save, issues } = await repo();
	await put(deckFile, deck('처음'));
	for (const file of [sceneFile, 'scenes/sample-card/Scene.svelte']) await put(file, await readFile(join(HUB, 'examples/content', file), 'utf8'));
	expect(await save(await commit()), issues.join()).toBe(true);
	const counts = [builds(), types()];
	expect(counts).toEqual([1, 1]);
	const folder = 'finals/2026-12-28-1a2b3c4d/';
	await put(folder + 'final.json', '{}');
	await put(folder + 'deck.html', '<!doctype html>');
	// 덱으로 읽으면 없는 그림 때문에 걸리는 글이다. 최종본은 테마만 검사한다.
	await put(folder + 'deck.json', picture);
	await put(deckFile, deck('보관한 뒤에 고친 덱'));
	const kept = await commit();
	expect(await save(kept), issues.join()).toBe(true);
	await rm(join(root, 'finals'), { recursive: true });
	await put(deckFile, deck('지운 뒤에 고친 덱'));
	expect(await save(await commit()), issues.join()).toBe(true);
	expect([builds(), types()]).toEqual(counts);

	const folders: string[] = [];
	expect(await withValidatedWriteCandidate(input(kept), async ({ contentRoot }) => { folders.push(...await readdir(contentRoot)); })).toBe(true);
	expect(folders).toContain('decks');
	expect(folders).not.toContain('finals');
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
	const kept = [...memory];
	for (const count of [3, 4]) {
		expect(await save(broken)).toBe(false);
		expect(builds()).toBe(count);
	}
	expect([...memory]).toEqual(kept);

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

	const kept = [...memory];
	version = builds;
	expect(await save(same), issues.join()).toBe(true);
	expect(builds()).toBe(2);
	expect([...memory]).toEqual(kept);
	expect(await save(same), issues.join()).toBe(true);
	expect(builds()).toBe(3);
}, 240_000);

it('내용 폴더 안의 패키지나 패치를 설치하는 내용은 답을 기억하지 않고 저장마다 타입을 검사한다', async () => {
	const { root, put, commit, builds, types, memory, save, issues } = await repo();
	expect(await lockedPackages(root)).toBe(true);
	const lock = await readFile(join(root, 'pnpm-lock.yaml'), 'utf8');
	await put('pnpm-lock.yaml', lock + '\npackages:\n  sample@1.0.0:\n    resolution: {integrity: sha512-a}\n');
	expect(await lockedPackages(root)).toBe(true);
	for (const text of ['sample@file:library/sample', 'resolution: {directory: media/sample, type: directory}', 'patchedDependencies:\n  a: b']) {
		await put('pnpm-lock.yaml', lock + text + '\n');
		expect(await lockedPackages(root), text).toBe(false);
	}
	await rm(join(root, 'pnpm-lock.yaml'));
	await expect(lockedPackages(root)).rejects.toThrow('ENOENT');

	await put('pnpm-lock.yaml', lock);
	await put('package.json', JSON.stringify({ private: true, type: 'module', dependencies: { 'card-title': 'file:./media/vendor' } }));
	await put('media/vendor/package.json', '{"name":"card-title","version":"1.0.0","type":"module","main":"index.js"}');
	await put('media/vendor/index.js', 'export const heading = "처음";');
	await put('media/vendor/index.d.ts', 'export declare const heading: string;');
	await put(sceneFile, await readFile(join(HUB, 'examples/content', sceneFile), 'utf8'));
	await put('scenes/sample-card/Scene.svelte', '<script lang="ts">import { heading } from "card-title";</script>\n<h1>{heading}</h1>');
	await put(deckFile, deck('처음'));
	await run('pnpm', ['install', '--lockfile-only', '--offline', '--ignore-workspace', '--no-frozen-lockfile'], { cwd: root });
	expect(await save(await commit()), issues.join()).toBe(true);
	// 빌더가 열지 않는 폴더의 자료가 설치를 거쳐 장면에 들어온다. 판을 적은 파일은 그대로다
	await put('media/vendor/data.json', '{}');
	expect(await save(await commit()), issues.join()).toBe(true);
	expect([builds(), types()]).toEqual([2, 2]);
	expect(memory.size).toBe(0);
}, 180_000);

it('타입 검사가 scenes/ 안에 머무는지 본다. 설정이나 장면이 밖을 가리키거나 모르는 설정이 있으면 머문다고 보지 않는다', async () => {
	const { root, put } = await repo();
	// 장면 작성 스킬이 적은 설정과 같다
	const config = JSON.parse(await readFile(join(FIXTURE_CONTENT, 'tsconfig.json'), 'utf8'));
	const tsconfig = (changed: object) => ({ 'tsconfig.json': '// 장면\n' + JSON.stringify({ ...config, ...changed }) });
	const options = (changed: object) => tsconfig({ compilerOptions: { ...config.compilerOptions, ...changed } });
	const component = (code: string) => ({ 'scenes/card/Scene.svelte': `<script lang="ts">\n\t${code}\n</script>\n<p>don't</p>` });
	const usual: Record<string, string> = {
		...tsconfig({}), 'package.json': '{"name":"library","type":"module"}',
		...component("import { note } from '../_shared/note.ts';\n\tconst unit = '/ 10 m/s', per = '/m/s', say = '1/2... 끝.', more = '더 보기...', tex = '\\\\alpha\\\\beta\\\\gamma';"),
		'scenes/_shared/note.ts': 'import size from "../_shared/size.json";\nexport const note = `../_shared/` + size;',
		// 장면 밖의 도구는 무엇을 불러오든 타입 검사에 들지 않는다
		'library/inbox/list.mjs': "import book from '../../decks/book/deck.json' with { type: 'json' };", 'ops/run.ts': "import '../library/inbox/list.mjs';"
	};
	const at = async (changed: Record<string, string>) => {
		const files = Object.entries({ ...usual, ...changed });
		for (const [path, data] of files) await put(path, data);
		return typesStayInScenes(root, new Map(files.map(([path]) => [path, '100644 1'])));
	};
	const inside: Record<string, string>[] = [
		{}, tsconfig({ $schema: 'https://json.schemastore.org/tsconfig', exclude: ['**/*.test.ts'], files: ['./scenes/_shared/note.ts'] }),
		options({ lib: ['ES2024', 'DOM.Iterable'], types: ['vite/client', '@types/node'], paths: { ...config.compilerOptions.paths, '#kit/*': ['scenes/_shared/*'] } }),
		// 주석과 여러 줄로 적은 글에 든 장면 밖의 경로는 불러오는 것이 아니다
		{ 'scenes/card/data.ts': '// ../../../data/four.py 가 쓴다\r\n/** ../../decks/book */\nexport const LINES = ["ab"];' },
		component("// '하나'에서 ../../decks/book/deck.json 을 읽는다"), component('const help = `\n../../decks/book\n`;')
	];
	for (const changed of inside) expect(await at(changed), JSON.stringify(changed)).toBe(true);
	const outside: Record<string, string>[] = [
		component("import type book from '../../decks/book/deck.json';"), component('type Shape = import("../../ops/shape.ts").Shape;'),
		component("import type { Snippet } from 'svelte/../../decks/book/deck.json';"), component("import type book from '/content/book/deck';"),
		component("import type book from '\\x2e\\x2E/.\\x2e/decks/book/deck.json';"), component("import type book from '..\\/..\\u002Fdecks/book/deck.json';"),
		component("import type book from '.\\u{2E}/.\\u{0000002e}/decks/book/deck.json';"),
		component("import type book from '..\\\\..\\\\decks\\\\book\\\\deck.json';"), component("import type book from '..\\x5c..\\u005Cdecks/book/deck.json';"),
		...['\n', '\r\n', '\r', '\u2028', '\u2029'].map((end) => component(`import type book from '../\\${end}../decks/book/deck.json';`)),
		// 줄바꿈이 든 조각을 ..가 지우면 이름에 줄바꿈이 없는 바깥 파일을 읽는다
		component('const load = () => import(`./temporary\n/../../../library/shape.ts`);'),
		component('const load = () => import(`svelte\r\n/../../../../library/shape.ts`);'),
		// 짝을 이룬 \는 경로의 구분자이고, 그 뒤의 줄바꿈은 이름의 글자다
		...['\u2028', '\u2029'].map((end) => component(`import type { Shape } from "../../library/\\\\${end}/../scenes/shape.ts";`)),
		component("import type book from '..\\\\\\\n../decks/book/deck.json';"),
		{ 'scenes/new.ts': '/// <reference path="..\\library\\shape.ts" />' },
		component("import type book from '.\\./\\.\\./decks/book/deck.json';"), component("export * from '../../scenes';"),
		...['#kit', 'scenes/a/b'].map((alias) => ({
			...options({ paths: { [alias + '/*']: ['./scenes/_shared/*'] } }), ...component(`import type book from '${alias}/../../decks/book/deck.json';`)
		})),
		component("import type book from '#../decks/book/deck.json';"), component("/** '하나'에서 ../../decks/book/deck.json 을 '읽는다' */"),
		{ 'scenes/new.tsx': '/** @jsxImportSource ../../library */\nexport const a = <p />;' }, { 'library/줄\n바꿈.ts': '' },
		{ 'scenes/new.ts': "export * from '../library/a.ts';" }, { 'Scenes/new.ts': "export * from '../library/a.ts';" }, { 'scenes/new.ts': "import type { a } from '..';" },
		{ 'scenes/kit/package.json': '{"types":"../../library/shape.ts"}' },
		tsconfig({ include: ['scenes/**/*.ts', 'library/**/*.ts'] }), tsconfig({ include: ['scenes/../decks/**/*.json'] }), tsconfig({ include: ['scenes/x\\..\\..\\decks/**/*.json'] }), tsconfig({ include: ['**/*.ts'] }),
		tsconfig({ include: undefined }), tsconfig({ files: ['ops/run.ts'] }), tsconfig({ extends: './ops/tsconfig.json' }), tsconfig({ references: [{ path: 'ops' }] }),
		options({ paths: { '#decks/*': ['./decks/*'] } }), ...['#*', 'kit.*', '*/kit/*'].map((alias) => options({ paths: { [alias]: ['./scenes/*'] } })),
		options({ baseUrl: 'library' }), options({ rootDirs: ['scenes', 'decks'] }), options({ typeRoots: ['library'] }),
		options({ types: ['./library/shape'] }), options({ types: ['x/../../library/shape'] }), options({ moduleSuffixes: ['/../../library/shape', ''] }),
		{ 'tsconfig.json': JSON.stringify(config) + '}' }, { 'package.json': '{"imports":{"#decks/*":"./decks/*"}}' }, { 'package.json': '{"name":"book","exports":{"./*":"./*"}}' }
	];
	for (const changed of outside) expect(await at(changed), JSON.stringify(changed)).toBe(false);
	expect(await at({})).toBe(true);
	// 설정이 없는 내용은 허브가 적은 설정으로 검사한다
	expect(await typesStayInScenes(root, new Map([['package.json', '100644 1']]))).toBe(true);
	await expect(typesStayInScenes(root, new Map([['scenes/none.ts', '100644 1']]))).rejects.toThrow('ENOENT');
});

it('장면이 있어도 앞 판과 같은 것을 읽는 저장은 답을 다시 쓰고, 장면이 다르면 새로 빌드한다', async () => {
	const { put, commit, builds, memory, save, issues } = await repo();
	await put(deckFile, deck('처음'));
	for (const file of [sceneFile, 'scenes/sample-card/Scene.svelte']) {
		await put(file, await readFile(join(HUB, 'examples/content', file), 'utf8'));
	}
	const first = await commit();
	expect(await save(first), issues.join()).toBe(true);
	for (const title of ['둘째', '셋째']) {
		await put(deckFile, deck(title));
		expect(await save(await commit()), issues.join()).toBe(true);
	}
	expect(builds()).toBe(1);
	expect(memory.size).toBe(1);
	// 앞 판이 없는 커밋은 기억한 답이 있어도 타입과 그림을 다시 보아야 하므로 폴더를 새로 만든다
	expect(await save(first), issues.join()).toBe(true);
	expect(builds()).toBe(2);
	await put(sceneFile, (await readFile(join(HUB, 'examples/content', sceneFile), 'utf8')).replace("'카드'", "'새 카드'"));
	expect(await save(await commit()), issues.join()).toBe(true);
	expect(builds()).toBe(3);
}, 180_000);

it('앞서 확인한 입력 그대로인 저장은 장면과 매체의 메타를 꺼내지 않고도 똑같이 거절한다. 요청이 있으면 장면을 꺼낸다', async () => {
	const { root, put, commit, builds, types, input, memory, issues } = await repo();
	const hash = 'b'.repeat(64);
	const meta = `media/meta/bb/${hash}.json`;
	const relation = `media/derived/${hash}/`;
	await put(deckFile, deck('처음'));
	for (const file of [sceneFile, 'scenes/sample-card/Scene.svelte']) await put(file, await readFile(join(HUB, 'examples/content', file), 'utf8'));
	await put(meta, JSON.stringify({ sha256: hash, size: 4, type: 'image/png' }));
	const written: string[] = [];
	const writeFileNow = fs.writeFile;
	fs.writeFile = (async (...args: Parameters<typeof writeFileNow>) => {
		if (typeof args[0] === 'string') written.push(args[0].split('/content/').at(-1) ?? '');
		return writeFileNow(...args);
	}) as typeof writeFileNow;
	syncBuiltinESMExports();
	onTestFinished(() => {
		fs.writeFile = writeFileNow;
		syncBuiltinESMExports();
	});
	/** 저장 하나가 임시 사본에 쓴 파일. */
	const save = async () => {
		const oid = await commit();
		written.length = issues.length = 0;
		const passed = await validateWriteCandidate({ ...input(oid), memory, report: (issue) => { issues.push(issue); } });
		return { passed, scenes: written.some((path) => path.startsWith('scenes/')), media: written.some((path) => path.startsWith('media/')) };
	};
	const all = { passed: true, scenes: true, media: true };
	const few = { passed: true, scenes: false, media: false };
	expect(await save(), issues.join()).toEqual(all);
	// 앞 판과 견준 첫 저장이 패키지와 타입을 확인한다
	await put(deckFile, deck('둘째'));
	expect(await save(), issues.join()).toEqual(all);
	await put(deckFile, deck('셋째'));
	expect(await save(), issues.join()).toEqual(few);

	const pictured = picture.replace('a'.repeat(64), hash);
	for (const [path, text, issue] of [
		[deckFile, deck('넷째', 'none'), '테마 none'], [deckFile, pictured, '[media-missing]'], [deckFile, picture, '[media-missing]'],
		[meta, '{', ''], [relation + '모르는 이름.json', '{}', '']
	] as const) {
		const before = path === meta ? await readFile(join(root, meta), 'utf8') : null;
		// 관계는 그 매체를 쓰는 덱이 있어야 본다
		await put(deckFile, path === deckFile ? text : pictured);
		await put(path, text);
		expect(await save(), path).toMatchObject({ passed: false });
		expect(issues.join()).toContain(issue);
		if (before) await put(meta, before);
		await rm(join(root, relation), { recursive: true, force: true });
	}
	await put(deckFile, deck('다섯째'));
	expect(await save(), issues.join()).toEqual(few);
	// 정해진 꼴이 아닌 이름이 섞이면 매체의 메타는 폴더에 펼쳐서 본다
	await rm(join(root, 'media/derived'), { recursive: true, force: true });
	await put('media/derived', '폴더 자리의 파일');
	expect(await save()).toEqual({ passed: true, scenes: false, media: true });
	await put(deckFile, pictured);
	expect(await save()).toMatchObject({ passed: false });
	await rm(join(root, 'media/derived'));
	await put(deckFile, deck('여섯째'));
	expect(await save(), issues.join()).toEqual(few);
	expect([builds(), types()]).toEqual([1, 1]);

	// 요청은 장면의 폴더를 열어 대상을 찾는다
	const request = (scene: string) => JSON.stringify({
		v: 1, id: 'r1', to: `scene:${scene}`, body: '고쳐 주세요', status: 'open', created: '2026-12-27T00:00:00Z', thread: []
	});
	await put('decks/book/requests/r1.json', request('sample-card'));
	expect(await save()).toMatchObject({ scenes: true, media: false });
}, 240_000);

it('답을 여덟 개까지 두고 가장 오래 쓰지 않은 것부터 버린다. 세대 폴더와 테마에 걸린 답은 두지 않는다', () => {
	const memory: BuildMemory = new Map();
	const answer = (id: string) => ({
		dir: '/세대', themeErrors: [], sourcePins: [],
		manifest: { id, player: { html: '', js: '', css: [] }, scenes: {}, themes: {} }
	});
	for (let n = 0; n < 8; n++) remember(memory, String(n), answer(String(n)));
	expect(recall(memory, '0')?.manifest.id).toBe('0');
	remember(memory, '8', answer('8'));
	remember(memory, '걸림', { ...answer('걸림'), themeErrors: [{ theme: 'a', rule: 'b', message: 'c' }] });
	expect([...memory.keys()]).toEqual(['2', '3', '4', '5', '6', '7', '0', '8']);
	expect(recall(memory, '1')).toBeUndefined();
	for (const kept of memory.values()) expect(kept).not.toHaveProperty('dir');
});

it('같은 입력으로 도는 빌드는 하나만 적고, 기다리는 쪽은 실패하거나 끊겨도 던지지 않고 풀린다', async () => {
	const memory: BuildMemory = new Map();
	expect(othersBuild(memory, 'a')).toBeUndefined();
	const jobs = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
	const first = sharedBuild(memory, 'a', () => jobs[0].promise);
	// 부르자마자 적혀, 바로 뒤에 온 쪽이 볼 수 있다
	expect(othersBuild(memory, 'a')).toBeInstanceOf(Promise);
	expect(othersBuild(memory, 'b')).toBeUndefined();
	expect(othersBuild(new Map(), 'a')).toBeUndefined();
	const second = sharedBuild(memory, 'a', () => jobs[1].promise);
	jobs[1].resolve('늦게 시작해 먼저 끝난 빌드');
	expect(await second).toBe('늦게 시작해 먼저 끝난 빌드');
	const stop = new AbortController();
	const [waiting, cut] = [othersBuild(memory, 'a'), othersBuild(memory, 'a', stop.signal)];
	expect(waiting).toBeInstanceOf(Promise);
	stop.abort();
	await cut;
	await othersBuild(memory, 'a', stop.signal);
	jobs[0].reject(new Error('빌드 실패'));
	await expect(first).rejects.toThrow('빌드 실패');
	await waiting;
	expect(othersBuild(memory, 'a')).toBeUndefined();
});

it('앞 판의 커밋과 읽는 파일을 비교한다. 더하기·지우기·이름·모드·링크가 하나라도 다르면 같지 않다', async () => {
	const { root, git, put, commit } = await repo();
	for (const path of ['scenes/a/scene.ts', 'scenes/b/scene.ts', 'themes/house/theme.css', '메모 "줄\n바꿈".md', deckFile]) await put(path, path);
	const first = await commit();
	const at = async (revision: string) => (await committedFiles(root, revision)).files;
	const base = await at(first);
	expect([...base.keys()]).toContain('메모 "줄\n바꿈".md');
	expect(sameInputs(base, await at('refs/heads/main'))).toBe(true);
	expect((await committedFiles(root, 'refs/heads/main')).commit).toBe(first);
	for (const revision of [first + '^1', 'refs/heads/none', '0'.repeat(40), first + ':scenes', '--all']) {
		await expect(committedFiles(root, revision), revision).rejects.toThrow();
	}

	// 읽지 않는 폴더의 자료와 테마의 판정은 달라도 된다. 미리보기가 쓸 수 있는 원본, 이름만 비슷한 폴더, 테마의 다른 파일은 읽는 것이다
	for (const [path, same] of [
		[deckFile, true], ['library/a.json', true], ['media/meta/a.json', true], ['write-tests/a.json', true], ['library/tool.mjs', true],
		['media/objects/ab/' + 'ab'.repeat(32), false], ['designs/a.json', false], ['library', false],
		['themes/house/theme.json', true], ['themes/house/fonts/theme.json', false], ['themes/house/theme2.json', false],
		['scenes/a/new.ts', false], ['tsconfig.json', false], ['.gitattributes', false]
	] as const) {
		await put(path, '새 내용');
		expect(sameInputs(base, await at(await commit())), path).toBe(same);
		await git('reset', '--hard', '-q', first);
	}
	const scene = join(root, 'scenes/a/scene.ts');
	const other = join(root, 'scenes/b/scene.ts');
	const moved = join(root, 'scenes/a/moved.ts');
	for (const change of [
		() => rm(scene), () => rename(scene, moved), () => chmod(scene, 0o755),
		async () => { await rm(scene); await symlink('../b/scene.ts', scene); },
		async () => { await rename(scene, moved); await rename(other, scene); await rename(moved, other); }
	]) {
		await change();
		// 커밋하기 전의 작업 트리는 보지 않는다
		expect(sameInputs(base, await at('HEAD'))).toBe(true);
		expect(sameInputs(base, await at(await commit())), String(change)).toBe(false);
		await git('reset', '--hard', '-q', first);
	}
}, 60_000);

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
