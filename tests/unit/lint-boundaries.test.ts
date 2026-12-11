import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { expect, it } from 'vitest';

const hubRoot = fileURLToPath(new URL('../../', import.meta.url));
const eslint = new ESLint({ cwd: hubRoot });

const cases: [file: string, code: string, blocked: boolean][] = [
	['src/lib/deck/ops.ts', "import { x } from '#lib/engine/stage.ts';", true],
	['src/lib/deck/ops.ts', "import { y } from '#lib/timeline/flatten.ts';", false],
	['src/lib/deck/ops.ts', "import type { SceneDef } from '#lib/scene-kit/types.ts';", false],
	['src/lib/deck/ops.ts', "import { d } from '#lib/scene-kit/define.ts';", true],
	['src/lib/deck/ops.ts', "import * as v from 'valibot';", false],
	['src/lib/deck/ops.ts', "import { onMount } from 'svelte';", true],
	['src/lib/deck/ops.ts', "import { page } from '$app/state';", true],
	['src/lib/deck/ops.ts', "import C from './C.svelte';", true],
	['src/lib/deck/ops.ts', "export const m = () => import('#lib/engine/stage.ts');", true],
	['src/lib/deck/ops.ts', "export const m = () => import('node:fs');", true],
	['src/lib/deck/ops.ts', "export const m = () => import('svelte');", true],
	['src/lib/deck/ops.ts', "export const m = () => import('#lib/timeline/flatten.ts');", false],
	['src/lib/timeline/flatten.ts', "import { readFile } from 'node:fs/promises';", true],
	['src/scenes/x/Scene.svelte', '<script lang="ts">import { s } from "#lib/engine/stage.ts";</script>', true],
	['src/scenes/x/scene.ts', "import { defineScene } from '@presentation-hub/scene-kit';", false],
	['src/scenes/x/scene.ts', "import * as v from 'valibot';", false],
	['src/scenes/x/scene.ts', "import { a } from './part.ts';", false],
	['src/scenes/x/scene.ts', "import { a } from '$lib/x.ts';", true],
	['src/scenes/x/scene.ts', "import { a } from '$app/state';", true],
	['src/scenes/x/scene.ts', "import { a } from '../../lib/engine/stage.ts';", true],
	['src/scenes/x/scene.ts', "import { a } from '/etc/passwd';", true],
	['src/scenes/x/scene.ts', 'export const r = Math.random();', true],
	['src/scenes/x/scene.ts', "export const p = fetch('/media/a');", true],
	['src/scenes/x/scene.ts', "export const p = globalThis.fetch('/media/a');", true],
	['src/scenes/x/scene.ts', "export const p = window.fetch('/media/a');", true],
	['src/scenes/x/scene.ts', "export const p = self.fetch('/media/a');", true],
	['src/scenes/x/scene.ts', 'export const m = (n: string) => import(`./${n}.ts`);', true],
	['src/scenes/x/scene.ts', "export const m = () => import('./part.ts');", false],
	['src/scenes/x/scene.ts', "export const m = () => import('#lib/engine/stage.ts');", true],
	['src/scenes/x/scene.ts', "export const m = () => import('$app/state');", true],
	['src/scenes/x/scene.ts', "export const m = () => import('../../lib/engine/stage.ts');", true],
	['src/scenes/x/scene.ts', "export const m = () => import('valibot');", false],
	['src/scenes/x/scene.ts', "export const names = Object.keys(import.meta.glob('../../decks/*/deck.json'));", true],
	['src/scenes/x/scene.ts', "export const mods = import.meta.glob('./*.ts', { eager: true });", true],
	['src/scenes/x/scene.ts', 'export const u = new URL(\'./a.png\', import.meta.url).href;', false],
	// glob 으로 시작하기만 하는 다른 이름은 막지 않는다
	['src/scenes/x/scene.ts', 'export const s = import.meta.globalSettings;', false],
	// 계산한 이름: 글자 그대로의 'glob' 은 막고, 변수 glob 은 막지 않는다(장면 플러그인의 검사와 같다)
	['src/scenes/x/scene.ts', 'export const g = import.meta["glob"](\'./*.ts\');', true],
	['src/scenes/x/scene.ts', "const glob = 'url';\nexport const u = import.meta[glob];", false],
	['examples/content/scenes/y/scene.ts', "import { a } from '#lib/engine/stage.ts';", true],
	['tests/fixtures/content/scenes/y/scene.ts', 'export const r = Math.random();', true],
	['src/routes/decks/+page.svelte', '<script lang="ts">import { w } from "#lib/server/write.ts";</script>', true],
	['src/routes/api/decks/+server.ts', "import { w } from '#lib/server/write.ts';", false],
	['src/lib/server/media/a.ts', "import { w } from '#lib/server/write.ts';", false],
	['src/hooks.server.ts', "import { w } from '#lib/server/write.ts';", false],
	['src/lib/library/x.server.ts', "import { w } from '#lib/server/write.ts';", false]
];

it.each(cases)('%s: %s', async (file, code, blocked) => {
	const [r] = await eslint.lintText(code, { filePath: `${hubRoot}${file}` });
	const hit = r.messages.some((m) => /no-restricted-(imports|globals|properties|syntax)/.test(m.ruleId ?? ''));
	expect(hit, JSON.stringify(r.messages)).toBe(blocked);
});
