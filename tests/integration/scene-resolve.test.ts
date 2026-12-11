import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build, type Plugin, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveContentPaths, sceneRoots, type ContentPaths } from '../../vite/content.ts';
import { HUB_ROOT } from '../../vite/paths.ts';
import { scenesPlugin } from '../../vite/scenes/plugin.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const REJECTED = [
	"import '../../outside.ts'", // 내용 폴더에 만든 파일
	"import './link-out/x.ts'", // 장면 뿌리 안의 링크가 밖의 파일을 가리킨다
	"import { defineScene } from '#lib/scene-kit/index.ts'",
	"import { page } from '$app/state'", // dev 에서는 별칭이 바꾼 절대 경로로 들어온다
	"import { x } from 'left-pad-not-installed'" // 허브 package.json 에 없는 이름(이름으로 먼저 거절)
];

const ENTRY = 'virtual:test-entry';
const ALL_SCENES = "import { scenes } from 'virtual:scenes';\nexport default Promise.all(scenes.map((s) => s.component()));\n";

// 진입 모듈을 가상 모듈로 넘긴다.
function entry(code: string): Plugin {
	return {
		name: 'test-entry',
		resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
		load: (id) => (id === `\0${ENTRY}` ? code : null)
	};
}

function buildWith(o: { content: ContentPaths; scenes: boolean; code: string }): Promise<Rolldown.RolldownOutput> {
	const plugins = [svelte(), entry(o.code)];
	if (o.scenes) plugins.push(scenesPlugin({ roots: sceneRoots(HUB_ROOT, o.content), hubRoot: HUB_ROOT }));
	return build({
		configFile: false,
		logLevel: 'silent',
		plugins,
		build: { write: false, rolldownOptions: { input: ENTRY } }
	}) as Promise<Rolldown.RolldownOutput>;
}

// 거절은 플러그인의 오류로만 인정한다. 바깥 메시지는 Rolldown이 앞에 무언가를 붙이므로 보지 않는다.
function pluginRejection(e: unknown): string | undefined {
	const errors = (e as { errors?: { plugin?: string; message?: string }[] }).errors ?? [];
	return errors.find((x) => x.plugin === 'presentation-hub:scenes' && x.message?.includes('장면 import 거절:'))?.message;
}

// import 한 줄을 Scene.svelte 에 담은 장면 폴더를 만든다. 가져온 이름은 한 번 써서 남긴다.
async function writeProbe(scenes: string, id: string, line: string): Promise<string> {
	const dir = join(scenes, id);
	await mkdir(dir, { recursive: true });
	await writeFile(
		join(dir, 'scene.ts'),
		`import { defineScene, text } from '@presentation-hub/scene-kit';\n` +
			`export default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { t: text({ label: 't' }) } });\n`
	);
	const names = /\{\s*(\w+)\s*\}/.exec(line)?.[1];
	const keep = names ? `\tconst keep = [${names}];\n\tvoid keep;\n` : '';
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">\n\t${line};\n${keep}</script>\n\n<p>${id}</p>\n`);
	await symlink(join(scenes, '..', 'linked'), join(dir, 'link-out'));
	return join(dir, 'Scene.svelte');
}

// 내용 뿌리에 장면 뿌리 밖의 파일 둘을 둔다. 묶였는지 볼 수 있게 부수 효과를 하나 둔다.
async function writeOutside(root: string): Promise<() => Promise<void>> {
	const body = (name: string) => `export const ${name} = 1;\n(globalThis as Record<string, unknown>).${name} = ${name};\n`;
	await writeFile(join(root, 'outside.ts'), body('outside'));
	await mkdir(join(root, 'linked'));
	await writeFile(join(root, 'linked/x.ts'), body('x'));
	return async () => {
		await rm(join(root, 'outside.ts'), { force: true });
		await rm(join(root, 'linked'), { recursive: true, force: true });
	};
}

describe.each(['build', 'dev'] as const)('%s', (path) => {
	let fixture: FixtureContent;
	let content: ContentPaths;
	let removeOutside: () => Promise<void>;
	let hub: Hub | undefined;

	beforeAll(async () => {
		fixture = await copyFixtureContent();
		content = resolveContentPaths(fixture.dir, HUB_ROOT);
		removeOutside = await writeOutside(content.root);
		if (path === 'dev') hub = await startHub({ content: fixture.dir });
	});

	afterAll(async () => {
		await hub?.close();
		await removeOutside?.();
		await fixture?.cleanup();
	});

	it('resolves @presentation-hub/scene-kit and valibot from an external scene', async () => {
		const card = join(content.scenes, 'sample-card');
		if (path === 'build') {
			const out = await buildWith({ content, scenes: true, code: ALL_SCENES });
			const chunks = out.output.filter((o): o is Rolldown.OutputChunk => o.type === 'chunk');
			const cardChunk = chunks.find((c) => c.code.includes('SAMPLE-CARD-MARKER'));
			expect(cardChunk).toBeDefined();
			const ids = chunks.flatMap((c) => c.moduleIds);
			expect(ids).toContain(join(HUB_ROOT, 'src/lib/scene-kit/index.ts'));
			expect(ids.some((id) => /[/\\]valibot[/\\]/.test(id))).toBe(true);
		} else {
			const svelteCode = (await hub!.server.transformRequest(`/@fs${card}/Scene.svelte`))?.code ?? '';
			expect(svelteCode).toContain('/src/lib/scene-kit/index.ts');
			expect(svelteCode).toMatch(/valibot/);
			const defCode = (await hub!.server.transformRequest(`/@fs${card}/scene.ts`))?.code ?? '';
			expect(defCode).toContain('/src/lib/scene-kit/index.ts');
		}
	});

	it.each(REJECTED.map((line, i) => [line, i] as const))('rejects %s with the plugin error', async (line, i) => {
		const scene = await writeProbe(content.scenes, `probe-${path}-${i}`, line);
		try {
			if (path === 'build') {
				const err = await buildWith({ content, scenes: true, code: ALL_SCENES }).then(
					() => undefined,
					(e: unknown) => e
				);
				expect(err, '빌드가 통과했다').toBeDefined();
				expect(pluginRejection(err), String(err)).toBeDefined();
			} else {
				await expect(hub!.server.transformRequest(`/@fs${scene}`)).rejects.toThrow('장면 import 거절:');
			}
		} finally {
			await rm(join(content.scenes, `probe-${path}-${i}`), { recursive: true, force: true });
		}
	});
});

// 대조(build 길만): 플러그인을 뺀 같은 빌드에서는 풀린다. 그래서 위 거절이 플러그인 덕이다.
describe('without scenesPlugin', () => {
	let fixture: FixtureContent;
	let content: ContentPaths;
	let removeOutside: () => Promise<void>;
	let inHub: string;

	beforeAll(async () => {
		fixture = await copyFixtureContent();
		content = resolveContentPaths(fixture.dir, HUB_ROOT);
		removeOutside = await writeOutside(content.root);
		// #lib 은 가장 가까운 package.json 이 허브의 것일 때만 풀린다(Node의 imports 규칙).
		// 허브 밖 체크아웃에서는 플러그인이 없어도 풀리지 않으므로, 기본 예제(examples/content)처럼
		// 허브 안에 있는 내용 폴더로 대조한다. .svelte-kit 은 git이 무시하는 자리다.
		await mkdir(join(HUB_ROOT, '.svelte-kit'), { recursive: true });
		inHub = await mkdtemp(join(HUB_ROOT, '.svelte-kit', 'ph-probe-'));
		await mkdir(join(inHub, 'scenes'));
		await writeOutside(inHub);
	});

	afterAll(async () => {
		await removeOutside?.();
		await fixture?.cleanup();
		if (inHub) await rm(inHub, { recursive: true, force: true });
	});

	it.each(REJECTED.slice(0, 3).map((line, i) => [line, i] as const))('without scenesPlugin, %s resolves', async (line, i) => {
		const root = line.includes('#lib') ? resolveContentPaths(inHub, HUB_ROOT) : content;
		const scene = await writeProbe(root.scenes, `probe-control-${i}`, line);
		// 장면 뿌리 밖의 이 파일이 실제로 묶였는지 본다
		const target = [join(root.root, 'outside.ts'), join(root.root, 'linked/x.ts'), join(HUB_ROOT, 'src/lib/scene-kit/index.ts')][i];
		try {
			const out = await buildWith({ content: root, scenes: false, code: `import ${JSON.stringify(scene)};\n` });
			const ids = out.output.flatMap((o) => (o.type === 'chunk' ? o.moduleIds : []));
			expect(ids).toContain(target);
			// 같은 자리에서 플러그인을 넣으면 거절된다
			const err = await buildWith({ content: root, scenes: true, code: ALL_SCENES }).then(
				() => undefined,
				(e: unknown) => e
			);
			expect(pluginRejection(err), String(err)).toBeDefined();
		} finally {
			await rm(join(root.scenes, `probe-control-${i}`), { recursive: true, force: true });
		}
	});
});
