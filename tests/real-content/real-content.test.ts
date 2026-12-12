import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, createGenerations } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { realContentRoot } from '../helpers/content.ts';

// 실제 내용 워크트리(HUB_TEST_CONTENT)에서 돌려도 되는 것만 본다. 워크트리를 그대로 빌드하고, 이 시험만의 이름
// (hub-test-<무작위>)으로 장면 폴더를 더하고 고치고 이름을 바꾸고 지우며 감시를 보고, 끝난 뒤 추적 파일의
// 해시가 처음과 같은지 본다. package.json 을 고치거나 있는 장면을 건드리는 시험은 여기에 두지 않는다.
// HUB_TEST_CONTENT 가 없으면 건너뛴다.

const root = realContentRoot();
const WAIT_MS = 60_000;
const git = promisify(execFile);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const OWN = /^hub-test-[0-9a-f]{8}$/;
const ownId = (): string => `hub-test-${randomBytes(4).toString('hex')}`;

// 시험용 장면은 scene-kit 과 svelte 만 import한다
const sceneTs = (id: string): string =>
	[
		"import { defineScene, text } from '@presentation-hub/scene-kit';",
		'',
		'export default defineScene({',
		`\tid: '${id}',`,
		'\tversion: 1,',
		"\tname: '실제 내용 시험',",
		"\tkind: 'slide',",
		"\tprops: { title: text({ label: '제목' }) }",
		'});',
		''
	].join('\n');

const sceneSvelte = (word: string): string =>
	[
		'<script lang="ts">',
		"\timport type { SceneInput } from '@presentation-hub/scene-kit';",
		'',
		'\tlet { props }: SceneInput = $props();',
		'</script>',
		'',
		`<p class="probe">${word} {props.title}</p>`,
		''
	].join('\n');

/** 추적 파일마다 내용의 해시. 파일 목록은 git 이 알려 준다 */
async function trackedHashes(dir: string): Promise<Record<string, string>> {
	const { stdout } = await git('git', ['-C', dir, 'ls-files', '-z'], { maxBuffer: 64 * 1024 * 1024 });
	const out: Record<string, string> = {};
	for (const rel of stdout.split('\0').filter((p) => p !== '')) {
		out[rel] = createHash('sha256')
			.update(await readFile(join(dir, rel)))
			.digest('hex');
	}
	return out;
}

describe.skipIf(root === undefined)('실제 내용 워크트리', () => {
	const content = root ?? '';
	const sceneDir = (id: string): string => join(content, 'scenes', id);
	const created = new Set<string>();
	const own = (): string => {
		const id = ownId();
		created.add(id);
		return id;
	};
	const writeScene = async (id: string, word: string): Promise<void> => {
		await mkdir(sceneDir(id), { recursive: true });
		await writeFile(join(sceneDir(id), 'scene.ts'), sceneTs(id));
		await writeFile(join(sceneDir(id), 'preview.json'), '{ "title": "미리보기" }\n');
		await writeFile(join(sceneDir(id), 'Scene.svelte'), sceneSvelte(word));
	};
	const removeOwn = async (id: string): Promise<void> => {
		if (!OWN.test(id)) throw new Error(`시험이 더한 장면이 아니다: ${id}`);
		await rm(sceneDir(id), { recursive: true, force: true });
	};

	let before: Record<string, string>;
	let cache: { dir: string; cleanup(): Promise<void> };

	beforeAll(async () => {
		before = await trackedHashes(content);
		cache = await tempDir('ph-real-cache-');
	});

	afterAll(async () => {
		for (const id of created) await removeOwn(id);
		await cache?.cleanup();
	});

	it('워크트리를 그대로 빌드한다', async () => {
		const result = await buildGeneration({ hubRoot: HUB, contentRoot: content, cacheDir: cache.dir }, scanScenes, quietLog);
		if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors, null, 2)}`);
		expect(result.manifest.id).toMatch(/^[0-9a-f]{16}$/);
	}, 120_000);

	it('제 이름으로 장면 폴더를 더하고 고치고 이름을 바꾸고 지우면 감시가 세대를 바꾼다', async () => {
		const watchCache = await tempDir('ph-real-watch-');
		const gens = createGenerations({
			settings: { hubRoot: HUB, contentRoot: content, cacheDir: watchCache.dir },
			builderJs: BUILDER,
			onBuild: () => {},
			onChange: () => {}
		});
		const scenes = async (): Promise<Record<string, unknown>> => (await gens.current()).generation?.manifest.scenes ?? {};
		const until = async (what: string, ok: () => Promise<boolean>): Promise<void> => {
			const deadline = Date.now() + WAIT_MS;
			while (!(await ok())) {
				if (Date.now() > deadline) throw new Error(`${what}을 기다리다 시간이 지났다`);
				await sleep(25);
			}
		};
		try {
			await until('처음 세대', async () => (await gens.current()).generation !== null);
			const id = own();
			const moved = own();

			await writeScene(id, '더함');
			await until('더한 장면', async () => id in (await scenes()));

			const entryOf = async (scene: string): Promise<string> => JSON.stringify((await scenes())[scene]);
			const first = await entryOf(id);
			await writeFile(join(sceneDir(id), 'Scene.svelte'), sceneSvelte('고침'));
			await until('고친 장면', async () => id in (await scenes()) && (await entryOf(id)) !== first);

			await rename(sceneDir(id), sceneDir(moved));
			await writeFile(join(sceneDir(moved), 'scene.ts'), sceneTs(moved));
			await until('바꾼 이름', async () => {
				const now = await scenes();
				return moved in now && !(id in now);
			});

			await removeOwn(moved);
			await until('지운 장면', async () => !(moved in (await scenes())));
		} finally {
			await gens.close();
			await watchCache.cleanup();
		}
	}, 240_000);

	it('끝난 뒤 추적 파일의 해시가 처음과 같다', async () => {
		for (const id of created) await removeOwn(id);
		expect(await trackedHashes(content)).toEqual(before);
	});
});
