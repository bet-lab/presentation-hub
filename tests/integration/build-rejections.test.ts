import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const BAD = 'bad-scene';

const sceneTs = (id: string): string =>
	`import { defineScene } from '@presentation-hub/scene-kit';\n\n` +
	`export default defineScene({ id: '${id}', version: 1, name: '거절 시험', kind: 'slide', props: {} });\n`;

// 내용 사본에 장면 하나를 더한다. script 는 Scene.svelte 의 스크립트 몸이다
const addScene = async (root: string, script: string, markup = '<p>x</p>', id = BAD): Promise<void> => {
	const dir = join(root, 'scenes', BAD);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'scene.ts'), sceneTs(id));
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">\n${script}\n</script>\n\n${markup}\n`);
};

const editPackage = async (root: string, edit: (pkg: { dependencies: Record<string, string> }) => void): Promise<void> => {
	const path = join(root, 'package.json');
	const pkg = JSON.parse(await readFile(path, 'utf8'));
	edit(pkg);
	await writeFile(path, `${JSON.stringify(pkg, null, '\t')}\n`);
};

type Setup = (root: string) => Promise<void>;

const CASES: [string, string, Setup][] = [
	[
		'장면이 ../../decks/demo/deck.json 을 import',
		'import-outside-scene-root',
		async (root) => {
			await mkdir(join(root, 'decks/demo'), { recursive: true });
			await writeFile(join(root, 'decks/demo/deck.json'), '{"title":"비공개"}\n');
			await addScene(root, "\timport deck from '../../decks/demo/deck.json';", '<p>{deck.title}</p>');
		}
	],
	[
		'장면 폴더 안의 링크가 뿌리 밖 파일을 가리킴',
		'import-outside-scene-root',
		async (root) => {
			await writeFile(join(root, 'outside.ts'), "export const secret = '비공개';\n");
			await addScene(root, "\timport { secret } from './link.ts';", '<p>{secret}</p>');
			await symlink(join(root, 'outside.ts'), join(root, 'scenes', BAD, 'link.ts'));
		}
	],
	[
		'장면이 $app/state 를 import',
		'hub-internal-import',
		(root) => addScene(root, "\timport { page } from '$app/state';", '<p>{page.url}</p>')
	],
	['장면이 setTimeout 을 부름', 'forbidden-api', (root) => addScene(root, '\tsetTimeout(() => {}, 10);')],
	['장면이 Math.random 을 부름', 'forbidden-api', (root) => addScene(root, '\tconst r = Math.random();', '<p>{r}</p>')],
	[
		'장면이 requestAnimationFrame 을 한 번만 부름',
		'forbidden-api',
		(root) => addScene(root, '\trequestAnimationFrame(() => {});')
	],
	[
		'장면이 const raf = window.requestAnimationFrame 으로 별칭을 만듦',
		'forbidden-api',
		(root) => addScene(root, '\tconst raf = window.requestAnimationFrame;\n\traf(() => {});')
	],
	['장면이 globalThis.setTimeout 을 부름', 'forbidden-api', (root) => addScene(root, '\tglobalThis.setTimeout(() => {}, 0);')],
	[
		'장면이 svelte/motion 의 spring 을 import',
		'forbidden-api',
		(root) => addScene(root, "\timport { spring } from 'svelte/motion';\n\tconst s = spring(0);", '<p>{$s}</p>')
	],
	[
		'내용 package.json 이 svelte 를 적음',
		'content-declares-hub-package',
		(root) =>
			editPackage(root, (pkg) => {
				pkg.dependencies.svelte = '^5.60.2';
			})
	],
	['scene.ts 의 id 가 폴더 이름과 다름', 'scene-id-mismatch', (root) => addScene(root, '', '<p>x</p>', 'other-name')],
	['Scene.svelte 의 문법이 깨짐', 'compile-failed', (root) => addScene(root, '', '<p>{</p>')],
	[
		'잠금 파일과 맞지 않는 package.json',
		'install-failed',
		(root) =>
			editPackage(root, (pkg) => {
				pkg.dependencies['d3-ease'] = '3.0.1';
			})
	]
];

const rejected = async (setup: Setup): Promise<{ result: BuildJson; cacheDir: string }> => {
	const content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	const cache = await tempDir('ph-cache-');
	cleanups.push(cache.cleanup);
	await setup(content.root);
	const result = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes);
	return { result, cacheDir: cache.dir };
};

describe('buildGeneration 의 거절', () => {
	it.each(CASES)('%s → %s', async (_name, rule, setup) => {
		const { result } = await rejected(setup);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.map((e) => e.rule)).toEqual([rule]);
		const [error] = result.errors;
		// 장면에서 난 거절은 그 장면을 가리킨다
		if (['import-outside-scene-root', 'hub-internal-import', 'forbidden-api', 'scene-id-mismatch'].includes(rule)) {
			expect(error?.scene).toBe(BAD);
		}
		expect(error?.message).not.toBe('');
	});

	it('거절된 빌드는 세대 폴더를 남기지 않는다', async () => {
		// Vite 가 도는 중에 거절되는 경우와 그 앞에서 거절되는 경우
		for (const setup of [CASES[0]?.[2], CASES[3]?.[2]]) {
			if (setup === undefined) throw new Error('시험의 경우가 없다');
			const { result, cacheDir } = await rejected(setup);
			expect(result.ok).toBe(false);
			const gens = join(cacheDir, 'generations');
			expect(existsSync(gens) ? await readdir(gens) : []).toEqual([]);
		}
	});
});
