import { spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { resolveContentPaths, type ContentPaths } from '../../vite/content.ts';
import { writeContentTsconfig } from '../../vite/content-tsconfig.ts';
import { HUB_ROOT } from '../../vite/paths.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';

let fixture: FixtureContent;
let content: ContentPaths;

beforeAll(async () => {
	fixture = await copyFixtureContent();
	content = resolveContentPaths(fixture.dir, HUB_ROOT);
});

afterAll(async () => {
	await fixture?.cleanup();
});

type Diagnostic = { file: string; message: string };

// svelte-check 의 기계용 출력에서 오류 줄을 읽는다.
function svelteCheck(tsconfig: string): Diagnostic[] {
	const r = spawnSync(join(HUB_ROOT, 'node_modules/.bin/svelte-check'), ['--tsconfig', tsconfig, '--output', 'machine'], {
		cwd: HUB_ROOT,
		encoding: 'utf8'
	});
	if (!/^\d+ COMPLETED /m.test(r.stdout)) throw new Error(`svelte-check 가 끝나지 않았다:\n${r.stdout}\n${r.stderr}`);
	const errors: Diagnostic[] = [];
	for (const line of r.stdout.split('\n')) {
		const err = /^\d+ ERROR "(.+?)" \d+:\d+ "(.*)"$/.exec(line);
		if (err) errors.push({ file: err[1]!, message: err[2]! });
	}
	return errors;
}

it('type-checks an external scene that imports the public name and valibot', () => {
	expect(svelteCheck(writeContentTsconfig(HUB_ROOT, content))).toEqual([]);
});

it('reports a type error in an external scene at that file', async () => {
	const dir = join(content.scenes, 'bad-type');
	await mkdir(dir);
	try {
		await writeFile(
			join(dir, 'scene.ts'),
			"import { defineScene } from '@presentation-hub/scene-kit';\nexport default defineScene({ id: 1 });\n"
		);
		// 공개 이름의 타입이 풀려야만 나는 오류다. 풀리지 않으면 progress 가 any 가 되어 오류가 없다.
		await writeFile(
			join(dir, 'Scene.svelte'),
			'<script lang="ts">\n\timport type { SceneComponentProps } from \'@presentation-hub/scene-kit\';\n\n\tlet { progress }: SceneComponentProps = $props();\n\tconst label: string = progress;\n</script>\n\n<p>{label}</p>\n'
		);
		const errors = svelteCheck(writeContentTsconfig(HUB_ROOT, content));
		expect(errors.some((e) => e.file.endsWith('bad-type/scene.ts')), JSON.stringify(errors)).toBe(true);
		expect(errors.some((e) => e.file.endsWith('bad-type/Scene.svelte')), JSON.stringify(errors)).toBe(true);
		expect(errors.filter((e) => /Cannot find module/.test(e.message))).toEqual([]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
