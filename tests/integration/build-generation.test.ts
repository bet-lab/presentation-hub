import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { builtinEnvironments } from 'vitest/runtime';
import { openDeck } from '../../src/apps/decks.server.ts';
import { openedDeckMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { manifestToDraw } from '../../src/slices/stage-build/content-check.server.ts';
import { buildGeneration, runBuilderProcess, sceneMetasOf, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck, type JsonValue } from '../../src/slices/timeline/index.ts';
import { copyFixtureContent, install, type FixtureContent } from '../helpers/content.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import {
	BUILDER,
	copyExampleContent,
	fakeHub,
	HUB,
	importClosure,
	listFiles,
	quietLog,
	tempDir
} from '../helpers/build.ts';
import { HUB_THEME_CONTRACT, themeCss, themeRoot } from '../helpers/theme.ts';

type Built = Extract<BuildJson, { ok: true }>;

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const newCache = async (): Promise<string> => {
	const tmp = await tempDir('ph-cache-');
	cleanups.push(tmp.cleanup);
	return tmp.dir;
};

const newContent = async (): Promise<FixtureContent> => {
	const content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	return content;
};

const build = (contentRoot: string, cacheDir: string, hubRoot = HUB): Promise<BuildJson> =>
	buildGeneration({ hubRoot, contentRoot, cacheDir }, scanScenes, HUB_THEME_CONTRACT, quietLog);

const mustBuild = async (contentRoot: string, cacheDir: string, hubRoot = HUB): Promise<Built> => {
	const result = await build(contentRoot, cacheDir, hubRoot);
	if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors, null, 2)}`);
	return result;
};

/** 그려 보는 검사가 다시 그릴 장면 */
const changedDrawings = (first: Built, next: Built): string[] => {
	const before = new Map(first.drawing?.scenes);
	return (next.drawing?.scenes ?? []).filter(([id, code]) => before.get(id) !== code).map(([id]) => id);
};

/** 세대 폴더의 파일마다의 내용. 반영은 캐시에 id가 같은 세대가 있으면 모든 파일이 같은지 본다 */
const filesIn = async ({ dir }: Built) =>
	new Map(await Promise.all((await listFiles(dir)).map(async (file) => [file, await readFile(join(dir, file), 'base64')] as const)));

const rules = (result: BuildJson): string[] => (result.ok ? [] : result.errors.map((e) => e.rule));

// 세대 폴더의 모든 JS
const allJs = async (dir: string): Promise<string> => {
	const files = (await listFiles(dir)).filter((f) => f.endsWith('.js'));
	const texts = await Promise.all(files.map((f) => readFile(join(dir, f), 'utf8')));
	return texts.join('\n');
};

// Svelte 클라이언트 런타임 한 벌에 한 번 드는 글. 효과를 돌리는 차례가 끝나지 않을 때 던지는 오류의 주소다
const SVELTE_RUNTIME_MARK = 'svelte.dev/e/effect_update_depth_exceeded';

// 세대의 장면 청크는 브라우저 모듈이다. Svelte 런타임은 불러올 때 DOM 의 원형을 읽으므로 그동안만 jsdom 전역을 건다
const withDom = async <T>(run: () => Promise<T>): Promise<T> => {
	const env = await builtinEnvironments.jsdom.setup(globalThis, { jsdom: { console: false } });
	try {
		return await run();
	} finally {
		await env.teardown(globalThis);
	}
};

const count = (text: string, mark: string): number => text.split(mark).length - 1;

// 시험용 내용 사본 하나를 여러 시험이 읽기만 한다. 고치는 시험은 제 사본을 쓴다
let shared: FixtureContent;
let sharedCache: string;
let sharedBuild: Built;

beforeAll(async () => {
	shared = await newContent();
	sharedCache = await newCache();
	sharedBuild = await mustBuild(shared.root, sharedCache);
});

describe('buildGeneration', () => {
	it('기본 예제 폴더를 빌드하면 manifest 에 허브의 기본 장면 열둘과 sample-card 가 있다', async () => {
		const example = await copyExampleContent();
		cleanups.push(example.cleanup);
		const result = await mustBuild(example.root, await newCache());
		expect(Object.keys(result.manifest.scenes).sort()).toEqual([
			'big-number',
			'chart',
			'comparison',
			'free-layout',
			'full-image',
			'key-question',
			'pan-board',
			'placeholder',
			'sample-card',
			'section',
			'timeline',
			'title',
			'two-column'
		]);
		expect(result.manifest.scenes.title?.preview).toEqual({ title: '발표 허브' });
		// 패닝 보드는 이어 가기를 받고, 제목 앵커와 단계마다의 멈춤점을 선언한다
		expect(result.manifest.scenes['pan-board']?.meta).toMatchObject({
			kind: 'continuous',
			anchors: ['heading'],
			beats: [0.2, 0.4, 0.6, 0.8, 1],
			beatDur: 900,
			continuable: true
		});
		expect(result.manifest.scenes.title?.meta).toMatchObject({ anchors: ['heading'] });
		// 실제 예제 덱의 넷째 자리에서 다섯째 자리로 넘어갈 때 이 두 선언만 짝이 된다
		const demo: JsonValue = JSON.parse(await readFile(join(example.root, 'decks/demo/deck.json'), 'utf8'));
		const timeline = expandDeck(demo, sceneMetasOf({ generation: result, lastBuild: null }));
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.stops.slice(3, 5).map((stop) => stop.segment)).toEqual([0, 1]);
		expect(timeline.segments[0]?.scene).toBe('pan-board');
		expect(timeline.segments[1]).toMatchObject({ scene: 'title', enter: { kind: 'morph' }, morphCandidates: ['heading'], warnings: [] });
		expect(timeline.segments[3]).toMatchObject({ continueFrom: 0, morphCandidates: [], warnings: [] });
		expect(result.manifest.id).toMatch(/^[0-9a-f]{16}$/);
	});

	it('자유 배치 미리보기의 멈춤점과 두 매체를 읽고 잘못된 상자는 칸마다 거절한다', async () => {
		const scenes = sceneMetasOf({ generation: sharedBuild, lastBuild: null });
		const layout = scenes.scenes.find(({ id }) => id === 'free-layout');
		expect(layout).toMatchObject({ name: '자유 배치', kind: 'slide', version: 1, beats: [0.17, 0.83, 1] });
		const contentRoot = await newCache();
		/** 같은 세대에서 나온 선언으로 실제 덱 파일을 연다. */
		const read = async (props: unknown) => {
			const segment = { id: 'page', scene: 'free-layout', sceneVersion: 1, seed: 1, props, beats: layout?.beats?.map((at) => ({ at })) };
			await putDeck(contentRoot, 'boxes', deckJson({ id: 'boxes', title: '배치', segments: [segment] }));
			return openDeck({ contentRoot, id: 'boxes', scenes });
		};
		const opened = await read(sharedBuild.manifest.scenes['free-layout']?.preview);
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		expect(openedDeckMediaUses(opened, scenes)).toEqual([
			{ ref: 'media:9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc', pixels: false },
			{ ref: 'media:bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449', pixels: false }
		]);

		const area = { x: 0, y: 0, width: 1, height: 1, rotation: 0, appear: 0 };
		const invalid = await read({ boxes: [
			{ ...area, kind: 'text', width: 0, text: '', color: '#000', font: 'serif' },
			{ ...area, kind: 'shape', shape: 'path', fill: 'url(x)', stroke: '--color-border', height: -1 },
			{ ...area, kind: 'video', src: 'https://example.invalid/video', appear: 4 },
			{ ...area, kind: 'image', src: 'data:,x', alt: '', style: 'display:none' },
			{ ...area, kind: 'html' }
		] });
		if (invalid.ok) throw new Error('선언과 다른 상자를 받았다');
		expect(invalid.errors.map(({ path }) => path).sort()).toEqual([
			'0/color', '0/font', '0/width', '1/fill', '1/height', '1/shape', '2/alt', '2/appear', '2/src', '3/src', '3/style', '4/kind'
		].map((path) => '/segments/0/props/boxes/' + path));
	});

	it('manifest 의 장면마다 scene.ts 를 평가해 얻은 meta 가 있고, 평가에 쓴 묶음은 세대 폴더에 남지 않는다', async () => {
		const scenes = sharedBuild.manifest.scenes;
		expect(Object.keys(scenes).sort()).toEqual([
			'big-number',
			'chart',
			'comparison',
			'css-motion',
			'free-layout',
			'full-image',
			'key-question',
			'lerp-card',
			'media-card',
			'pan-board',
			'placeholder',
			'probe-media',
			'progress-part',
			'raw-canvas',
			'sample-card',
			'section',
			'timeline',
			'title',
			'two-column',
			'webgl-probe'
		]);
		expect(scenes['probe-media']?.meta).toEqual({
			id: 'probe-media',
			version: 1,
			name: '매체 탐침',
			kind: 'continuous',
			fields: {
				clip: { kind: 'media', label: '영상', description: null, pixels: false },
				texture: { kind: 'media', label: '텍스처', description: null, pixels: true }
			},
			anchors: [],
			beats: null,
			beatDur: 800,
			continuable: false,
			variantOf: null
		});
		expect(scenes.title?.meta).toMatchObject({ id: 'title', kind: 'slide', fields: { title: { kind: 'text', label: '제목', description: null } } });
		// 디스크의 manifest.json 도 같은 값이다
		const onDisk = JSON.parse(await readFile(join(sharedBuild.dir, 'manifest.json'), 'utf8'));
		for (const id of Object.keys(scenes)) expect(onDisk.scenes[id].meta, id).toEqual(scenes[id]?.meta);
		// 메타를 얻으려고 묶은 모듈과 평가 기록은 세대의 파일이 아니다
		const files = await listFiles(sharedBuild.dir);
		expect(files.filter((f) => f.endsWith('.mjs') || f.endsWith('.jsonl') || f.startsWith('.'))).toEqual([]);
		expect((await readdir(join(sharedCache, 'generations'))).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('meta 를 싣기 전의 판이 만든 manifest.json 이 같은 세대 폴더에 있으면 새로 만든 세대로 바꾼다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const first = await mustBuild(content.root, cache);
		const file = join(first.dir, 'manifest.json');
		const old = JSON.parse(await readFile(file, 'utf8'));
		for (const id of Object.keys(old.scenes)) delete old.scenes[id].meta;
		await writeFile(file, JSON.stringify(old));

		const again = await mustBuild(content.root, cache);
		expect(again.dir).toBe(first.dir);
		expect(again.manifest).toEqual(first.manifest);
		expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(first.manifest);
		expect((await readdir(join(cache, 'generations'))).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('세대 폴더의 manifest.json 을 읽지 못하면(꼴이 틀린 것이 아니라 읽기가 실패하면) 그 폴더를 지우지 않고 빌드를 거절한다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const first = await mustBuild(content.root, cache);
		const file = join(first.dir, 'manifest.json');
		const before = (await stat(first.dir)).ino;
		// 읽기 권한을 걷어 읽기 오류를 낸다. 파일의 내용은 멀쩡하다
		await chmod(file, 0o000);
		let blocked: BuildJson;
		try {
			blocked = await build(content.root, cache);
		} finally {
			await chmod(file, 0o644);
		}

		expect(rules(blocked)).toEqual(['compile-failed']);
		expect((await stat(first.dir)).ino).toBe(before);
		expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(first.manifest);
		expect((await readdir(join(cache, 'generations'))).filter((name) => name.startsWith('.'))).toEqual([]);

		// 읽기가 돌아오면 그 세대를 그대로 쓴다
		const again = await mustBuild(content.root, cache);
		expect(again.dir).toBe(first.dir);
		expect((await stat(first.dir)).ino).toBe(before);
	});

	it('리포 밖 복사본에서 lerp-card 의 d3-interpolate 가 내용 폴더의 node_modules 에서 풀린다', async () => {
		// 허브는 이 패키지에 의존하지 않는다
		expect(existsSync(join(HUB, 'node_modules/d3-interpolate'))).toBe(false);
		expect(relative(HUB, shared.root).startsWith('..')).toBe(true);
		const lerp = sharedBuild.manifest.scenes['lerp-card'];
		expect(lerp).toBeDefined();
		const closure = await importClosure(sharedBuild.dir, lerp?.js ?? '');
		const code = (await Promise.all(closure.map((f) => readFile(join(sharedBuild.dir, f), 'utf8')))).join('\n');
		// d3-color 의 이름 붙은 색 표. d3-interpolate 의 interpolateRgb 가 부른다
		expect(code).toContain('aliceblue');
	});

	it('세대의 JS 에 svelte 런타임이 한 벌만 든다', async () => {
		expect(count(await allJs(sharedBuild.dir), SVELTE_RUNTIME_MARK)).toBe(1);
	});

	it('raw-canvas 의 장면 청크는 svelte 를 import 하지 않는다', async () => {
		const raw = sharedBuild.manifest.scenes['raw-canvas'];
		expect(raw).toBeDefined();
		const closure = await importClosure(sharedBuild.dir, raw?.js ?? '');
		const code = (await Promise.all(closure.map((f) => readFile(join(sharedBuild.dir, f), 'utf8')))).join('\n');
		expect(count(code, SVELTE_RUNTIME_MARK)).toBe(0);
		// Svelte 장면은 런타임에 닿는다(표식이 맞는 것을 함께 본다)
		const lerp = await importClosure(sharedBuild.dir, sharedBuild.manifest.scenes['lerp-card']?.js ?? '');
		const lerpCode = (await Promise.all(lerp.map((f) => readFile(join(sharedBuild.dir, f), 'utf8')))).join('\n');
		expect(count(lerpCode, SVELTE_RUNTIME_MARK)).toBe(1);
	});

	it('같은 소스를 두 번 빌드하면 세대 id 가 같고, 장면 파일을 고치면 달라진다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const first = await mustBuild(content.root, cache);
		const again = await mustBuild(content.root, cache);
		expect(again.manifest.id).toBe(first.manifest.id);
		expect(again.dir).toBe(first.dir);
		expect(again.manifest.signatures).toEqual(first.manifest.signatures);

		const file = join(content.root, 'scenes/sample-card/Scene.svelte');
		await writeFile(file, (await readFile(file, 'utf8')).replace('56px', '60px'));
		const edited = await mustBuild(content.root, cache);
		expect(edited.manifest.id).not.toBe(first.manifest.id);
		expect(edited.dir).not.toBe(first.dir);
		const before = new Map(first.manifest.signatures?.scenes);
		const after = new Map(edited.manifest.signatures?.scenes);
		expect(after.get('sample-card')).not.toBe(before.get('sample-card'));
		expect(after.get('title')).toBe(before.get('title'));
		expect(edited.manifest.signatures?.player).toBe(first.manifest.signatures?.player);
		expect(changedDrawings(first, edited)).toEqual(['sample-card']);
		// 서명 일부가 사라진 목록은 그 세대의 유효한 캐시가 아니다.
		const fileOnDisk = join(edited.dir, 'manifest.json');
		const incomplete = { ...edited.manifest, signatures: { ...edited.manifest.signatures, scenes: [] } };
		await writeFile(fileOnDisk, JSON.stringify(incomplete));
		expect((await mustBuild(content.root, cache)).manifest).toEqual(edited.manifest);
	});

	it('내용을 둔 폴더가 달라도 설치한 패키지를 쓰는 장면까지 코드의 서명이 같다', async () => {
		const { root } = await newContent();
		// 패키지가 자바스크립트만이 아니라 스타일이 있는 컴포넌트와 묶이지 않는 크기의 자산도 준다
		const badge = join(root, 'vendor/badge');
		await mkdir(badge, { recursive: true });
		await writeFile(join(badge, 'package.json'), JSON.stringify({
			name: 'badge', version: '1.0.0', type: 'module', exports: { '.': { svelte: './Badge.svelte' }, './mark.svg': './mark.svg' }
		}));
		await writeFile(join(badge, 'Badge.svelte'), '<b>표</b>\n<style>b { padding: 4px }</style>\n');
		await writeFile(join(badge, 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><desc>' + 'x'.repeat(6000) + '</desc></svg>');
		const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
		await writeFile(join(root, 'package.json'), JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, badge: 'file:./vendor/badge' } }));
		await install(root, ['--lockfile-only', '--offline', '--no-frozen-lockfile']);
		const file = join(root, 'scenes/sample-card/Scene.svelte');
		await writeFile(file, (await readFile(file, 'utf8')).replace(
			'<script lang="ts">', "<script lang=\"ts\">\n\timport Badge from 'badge';\n\timport mark from 'badge/mark.svg';"
		) + '\n<Badge /><img src={mark} alt="" />\n');
		const moved = join(await newCache(), 'moved');
		await cp(root, moved, { recursive: true, filter: (from) => !from.split(sep).includes('node_modules') });

		const [first, second] = [await mustBuild(root, await newCache()), await mustBuild(moved, await newCache())];
		expect(changedDrawings(first, second)).toEqual([]);
		expect(second.drawing).toEqual(first.drawing);
		expect(first.drawing?.scenes.map(([id]) => id)).toEqual(expect.arrayContaining(['lerp-card', 'sample-card']));
	});

	it('그림을 정하는 코드의 서명은 캐시 폴더와 다른 장면에 매이지 않는다', async () => {
		const content = await newContent();
		const file = join(content.root, 'scenes/sample-card/Scene.svelte');
		const mark = join(content.root, 'scenes/sample-card/mark.svg');
		await writeFile(mark, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
		await writeFile(file, (await readFile(file, 'utf8')).replace('<script lang="ts">', "<script lang=\"ts\">\n\timport mark from './mark.svg';") + '\n<img src={mark} alt="" />\n');
		const first = await mustBuild(content.root, await newCache());
		expect(first.drawing?.scenes).toHaveLength(Object.keys(first.manifest.scenes).length);
		const { bake, themes } = first.manifest.signatures ?? {};
		expect(manifestToDraw(first).drawing).toEqual({ ...first.drawing, bake, themes });
		// 라이브의 캐시와 검사용 캐시는 깊이도 다르다
		const deep = join(await newCache(), 'checks/candidate');
		await mkdir(deep, { recursive: true });
		const again = await mustBuild(content.root, deep);
		expect(again.drawing).toEqual(first.drawing);
		expect(await filesIn(again)).toEqual(await filesIn(first));

		await writeFile(mark, '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"/>');
		expect(changedDrawings(first, await mustBuild(content.root, await newCache()))).toEqual(['sample-card']);
		await writeFile(mark, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');

		// 런타임의 다른 함수를 쓰면 공용 청크가 달라져, 고치지 않은 장면의 묶은 파일도 바뀐다
		await writeFile(file, await readFile(file, 'utf8') + '\n<input class={{ wide: true }} value="1" onclick={() => 1} hidden />\n');
		const edited = await mustBuild(content.root, await newCache());
		expect(new Map(edited.manifest.signatures?.scenes).get('title')).not.toBe(new Map(first.manifest.signatures?.scenes).get('title'));
		expect(changedDrawings(first, edited)).toEqual(['sample-card']);
		expect(edited.drawing?.player).toBe(first.drawing?.player);
	});

	it('코드가 그대로여도 package.json이 묶는 법을 바꾸면 그 파일에 걸리는 장면의 서명이 달라진다', async () => {
		const { root } = await newContent();
		const put = async (path: string, text: string) => {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await writeFile(join(root, path), text);
		};
		const marks = (exports: object) => put('vendor/marks/package.json', JSON.stringify({ name: 'marks', version: '1.0.0', type: 'module', exports }));
		await marks({ './a': './a.js', './b': './b.js' });
		for (const name of ['a', 'b']) await put(`vendor/marks/${name}.js`, `export const mark = '${name}';\n`);
		const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
		const declared = { ...manifest, dependencies: { ...manifest.dependencies, marks: 'file:./vendor/marks' } };
		await put('package.json', JSON.stringify(declared));
		await install(root, ['--lockfile-only', '--offline', '--no-frozen-lockfile']);
		const scene = 'scenes/sample-card/Scene.svelte';
		await put(scene, (await readFile(join(root, scene), 'utf8')).replace(
			'<script lang="ts">', "<script lang=\"ts\">\n\timport { mark as a } from 'marks/a';\n\timport { mark as b } from 'marks/b';"
		) + '\n<b>{a}{b}</b>\n');
		const first = await mustBuild(root, await newCache());

		// 이름 둘이 가리키는 파일만 맞바꾸고, 다른 장면 하나의 폴더에만 선언을 둔다
		await marks({ './a': './b.js', './b': './a.js' });
		await put('scenes/lerp-card/package.json', '{"type":"module","sideEffects":false}');
		const swapped = await mustBuild(root, await newCache());
		expect(changedDrawings(first, swapped).toSorted()).toEqual(['lerp-card', 'sample-card']);

		// 내용의 선언은 내용의 모든 장면에 닿고 허브의 장면에는 닿지 않는다
		await put('package.json', JSON.stringify({ ...declared, sideEffects: false }));
		const bare = await mustBuild(root, await newCache());
		expect(changedDrawings(swapped, bare).toSorted()).toEqual((await readdir(join(root, 'scenes'))).toSorted());
		expect(bare.drawing?.player).toBe(first.drawing?.player);

		// 묶음에 닿지 않는 칸은 세대를 바꾸지 않는다. 그 세대를 반영할 수 있게 달라진 서명을 파일로 남기지 않는다
		await put('package.json', JSON.stringify({ ...declared, sideEffects: false, description: '설명' }));
		const described = await mustBuild(root, await newCache());
		expect(described.manifest.id).toBe(bare.manifest.id);
		expect(described.drawing).not.toEqual(bare.drawing);
		expect(await filesIn(described)).toEqual(await filesIn(bare));
	});

	it('다른 장면 때문에 함께 쓰는 컴포넌트의 스타일이 나뉘고 차례가 뒤집혀도 고치지 않은 장면의 서명은 그대로다', async () => {
		const { root } = await newContent();
		const shared = join(root, 'scenes/_shared');
		await mkdir(shared);
		await writeFile(join(shared, 'Badge.svelte'), '<b class="badge">표</b>\n<style>.badge { padding: 4px }</style>\n');
		await writeFile(join(shared, 'Frame.svelte'), '<i class="frame">틀</i>\n<style>.frame { margin: 2px }</style>\n');
		const card = join(root, 'scenes/sample-card');
		const using = async (id: string, names: string[]) => {
			const dir = join(root, 'scenes', id);
			await cp(card, dir, { recursive: true });
			await writeFile(join(dir, 'scene.ts'), (await readFile(join(card, 'scene.ts'), 'utf8')).replace("'sample-card'", `'${id}'`));
			await writeFile(join(dir, 'Scene.svelte'), (await readFile(join(card, 'Scene.svelte'), 'utf8')).replace(
				'<script lang="ts">', '<script lang="ts">\n' + names.map((name) => `\timport ${name} from '../_shared/${name}.svelte';\n`).join('')
			) + names.map((name) => `<${name} />\n`).join(''));
		};
		await using('both-one', ['Badge', 'Frame']);
		await using('both-two', ['Frame', 'Badge']);
		const style = async ({ manifest, dir }: Built) => {
			const files = await Promise.all((manifest.scenes['both-two']?.css ?? []).map((file) => readFile(join(dir, file), 'utf8')));
			return { count: files.length, order: files.join('').match(/\.(?:badge|frame)\b/g) };
		};
		const first = await mustBuild(root, await newCache());
		// 한 파일에 묶이면 다른 장면이 부르는 차례를 따르고, 하나만 쓰는 장면이 생겨 나뉘면 제가 부르는 차례를 따른다
		await using('only-badge', ['Badge']);
		const more = await mustBuild(root, await newCache());
		const before = await style(first);
		expect(before.order).toEqual(['.badge', '.frame']);
		expect(await style(more)).toEqual({ count: before.count + 1, order: ['.frame', '.badge'] });
		expect(changedDrawings(first, more)).toEqual(['only-badge']);
	});

	it('테마 파일만 고쳐도 세대 id 가 달라지고, 새 세대의 manifest.themes.plain.css 가 가리키는 파일에 고친 값이 있다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const first = await mustBuild(content.root, cache);
		expect(first.manifest.themes.plain?.css).toMatch(/^themes\/plain\/theme-[0-9a-f]{8}\.css$/);

		// 검사를 통과하는 꼴로 고친다. 걸리면 세대에서 빠진다(tests/integration/theme-check.test.ts)
		const edit = `${themeRoot('plain')} {\n\t--stage-background: #102030;\n}\n`;
		await writeFile(join(content.root, 'themes/plain/theme.css'), themeCss('plain', edit));
		const edited = await mustBuild(content.root, cache);
		expect(edited.manifest.id).not.toBe(first.manifest.id);
		const css = await readFile(join(edited.dir, edited.manifest.themes.plain?.css ?? ''), 'utf8');
		expect(css).toContain('#102030');
		const before = new Map(first.manifest.signatures?.themes);
		const after = new Map(edited.manifest.signatures?.themes);
		expect(after.get('plain')).not.toBe(before.get('plain'));
		expect(after.get('default')).toBe(before.get('default'));
		expect(edited.manifest.signatures?.scenes).toEqual(first.manifest.signatures?.scenes);
	});

	it('세대를 만든 뒤 장면 폴더의 이름만 바꾸면(scene.ts 의 id 는 그대로) scene-id-mismatch 로 거절되고 앞 세대 폴더가 남는다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const first = await mustBuild(content.root, cache);
		await rename(join(content.root, 'scenes/sample-card'), join(content.root, 'scenes/sample-card-2'));
		const result = await build(content.root, cache);
		expect(rules(result)).toEqual(['scene-id-mismatch']);
		expect(result.ok || result.errors[0]?.scene).toBe('sample-card-2');
		expect(existsSync(join(first.dir, 'manifest.json'))).toBe(true);
	});

	it('허브와 내용의 테마 뿌리에 같은 id 가 있으면 duplicate-theme-id 로 거절된다', async () => {
		const hub = await fakeHub({ plain: ':root { --x: 1; }\n' });
		cleanups.push(hub.cleanup);
		const result = await build(shared.root, await newCache(), hub.root);
		expect(rules(result)).toEqual(['duplicate-theme-id']);
		expect(result.ok || result.errors[0]?.message).toContain('plain');
	});

	it('장면 뿌리 아래 .으로 시작하는 폴더와 node_modules 의 파일을 고쳐도 세대 id 가 같다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const first = await mustBuild(content.root, cache);
		for (const rel of ['scenes/.cache/x.txt', 'scenes/sample-card/.DS_Store', 'scenes/sample-card/node_modules/y.js']) {
			const file = join(content.root, rel);
			await cp(join(content.root, 'package.json'), file);
		}
		const again = await mustBuild(content.root, cache);
		expect(again.manifest.id).toBe(first.manifest.id);
	});

	it('허브 테마 뿌리나 내용의 themes 폴더가 없어도 빌드된다', async () => {
		const content = await newContent();
		await rm(join(content.root, 'themes'), { recursive: true });
		const hub = await fakeHub({});
		cleanups.push(hub.cleanup);
		expect(existsSync(join(hub.root, 'src/themes'))).toBe(false);
		const result = await mustBuild(content.root, await newCache(), hub.root);
		expect(result.manifest.themes).toEqual({});
		expect(Object.keys(result.manifest.scenes)).toContain('raw-canvas');
	});

	it('세대 폴더의 맨 위에 player.html 이 있고 허브의 .svelte-kit/ 와 build/ 에 새 파일이 없다', async () => {
		const content = await newContent();
		const before = {
			kit: await listFiles(join(HUB, '.svelte-kit')),
			build: await listFiles(join(HUB, 'build'))
		};
		const result = await mustBuild(content.root, await newCache());
		expect(result.manifest.player.html).toBe('player.html');
		expect(existsSync(join(result.dir, 'player.html'))).toBe(true);
		expect(existsSync(join(result.dir, result.manifest.player.js))).toBe(true);
		expect(await listFiles(join(HUB, '.svelte-kit'))).toEqual(before.kit);
		expect(await listFiles(join(HUB, 'build'))).toEqual(before.build);
	});

	it('설치를 한 번 한 뒤 package.json 의 의존성만 고치면(잠금 파일은 그대로) install-failed 로 거절된다', async () => {
		const content = await newContent();
		const cache = await newCache();
		await mustBuild(content.root, cache);
		expect(existsSync(join(content.root, 'node_modules/.hub-install-hash'))).toBe(true);

		const pkgPath = join(content.root, 'package.json');
		const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
		pkg.dependencies['d3-ease'] = '3.0.1';
		await writeFile(pkgPath, `${JSON.stringify(pkg, null, '\t')}\n`);
		expect(rules(await build(content.root, cache))).toEqual(['install-failed']);
	});

	it('빌드된 장면 청크를 import 하면 mount, scene, configureMedia 가 있다', async () => {
		for (const id of ['raw-canvas', 'lerp-card']) {
			const file = join(sharedBuild.dir, sharedBuild.manifest.scenes[id]?.js ?? '');
			const mod = await withDom(() => import(pathToFileURL(file).href));
			expect(typeof mod.mount, id).toBe('function');
			expect(typeof mod.configureMedia, id).toBe('function');
			expect(mod.scene?.id, id).toBe(id);
		}
	});

	it('한 세대의 출력을 서로 다른 두 주소로 불러 저마다 해석기를 걸면 같은 장면이 저마다의 주소를 낸다', async () => {
		// 세대가 바뀌면 주소가 달라져 scene-kit 청크가 다른 모듈 인스턴스가 된다. 두 폴더로 복사해 그 경우를 만든다
		const places = await Promise.all(['a', 'b'].map(async (name) => {
			const tmp = await tempDir(`ph-gen-${name}-`);
			cleanups.push(tmp.cleanup);
			await cp(sharedBuild.dir, tmp.dir, { recursive: true });
			return tmp.dir;
		}));
		const js = sharedBuild.manifest.scenes['raw-canvas']?.js ?? '';
		const [a, b] = await Promise.all(places.map((dir) => import(pathToFileURL(join(dir, js)).href)));
		a.configureMedia((ref: string) => `/a/${ref.slice('media:'.length)}`);
		b.configureMedia((ref: string) => `/b/${ref.slice('media:'.length)}`);

		const ref = `media:${'0'.repeat(64)}`;
		const input = {
			progress: 0.5,
			time: 0,
			props: { background: ref },
			phase: 'active',
			mode: 'present',
			seed: 1,
			canvas: { width: 1280, height: 720 }
		};
		const urls = await withDom(async () =>
			[a, b].map((mod) => {
				const target = document.createElement('div');
				document.body.append(target);
				const mounted = mod.mount(target, input);
				// jsdom 은 그림을 읽지 않는다. 준비 신호는 보지 않는다
				mounted.ready?.catch(() => {});
				return target.querySelector('canvas')?.dataset.background;
			})
		);
		expect(urls).toEqual([`/a/${'0'.repeat(64)}`, `/b/${'0'.repeat(64)}`]);
	});

	it('플레이어 HTML 의 script 와 link 주소가 ./ 로 시작한다', async () => {
		const html = await readFile(join(sharedBuild.dir, 'player.html'), 'utf8');
		const refs = [...html.matchAll(/<(?:script|link)\b[^>]*\s(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '');
		// data: 로 넣은 아이콘은 세대의 파일이 아니다
		const files = refs.filter((r) => !r.startsWith('data:'));
		expect(files.length).toBeGreaterThan(0);
		for (const ref of files) expect(ref).toMatch(/^\.\//);
	});

	it('서로 다른 내용 뿌리 둘을 차례로 요청해도 같은 빌더 진입점이 저마다의 장면 목록을 낸다', async () => {
		const example = await copyExampleContent();
		cleanups.push(example.cleanup);
		const cache = await newCache();
		// 빌더 진입점(build/builder.js)을 프로세스로 띄워 두 번 요청한다
		const viaBuilder = async (contentRoot: string): Promise<Built> => {
			const result = await runBuilderProcess({ hubRoot: HUB, contentRoot, cacheDir: cache }, { builderJs: BUILDER, timeoutMs: 120_000 });
			if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors, null, 2)}`);
			return result;
		};
		const one = await viaBuilder(example.root);
		const two = await viaBuilder(shared.root);
		expect(Object.keys(one.manifest.scenes).sort()).toEqual([
			'big-number',
			'chart',
			'comparison',
			'free-layout',
			'full-image',
			'key-question',
			'pan-board',
			'placeholder',
			'sample-card',
			'section',
			'timeline',
			'title',
			'two-column'
		]);
		expect(Object.keys(two.manifest.scenes).sort()).toEqual([
			'big-number',
			'chart',
			'comparison',
			'css-motion',
			'free-layout',
			'full-image',
			'key-question',
			'lerp-card',
			'media-card',
			'pan-board',
			'placeholder',
			'probe-media',
			'progress-part',
			'raw-canvas',
			'sample-card',
			'section',
			'timeline',
			'title',
			'two-column',
			'webgl-probe'
		]);
		expect(one.manifest.id).not.toBe(two.manifest.id);
	});

	it('pnpm 의 전역 가상 저장소를 켠 환경에서도 내용 의존성이 내용 폴더의 node_modules 에 깔려 빌드된다', async () => {
		const content = await newContent();
		const key = 'pnpm_config_enable_global_virtual_store';
		const before = process.env[key];
		process.env[key] = 'true';
		try {
			const result = await mustBuild(content.root, await newCache());
			expect(Object.keys(result.manifest.scenes)).toContain('lerp-card');
		} finally {
			if (before === undefined) delete process.env[key];
			else process.env[key] = before;
		}
		const real = await realpath(join(content.root, 'node_modules/d3-interpolate'));
		expect(real.startsWith(join(content.root, 'node_modules') + sep)).toBe(true);
	});

	it('전역 가상 저장소로 깔린 node_modules 가 있어도 터미널 없이 다시 깔아 빌드된다', async () => {
		const content = await newContent();
		// 사용자가 전역 가상 저장소를 켠 채 손으로 깐 상태. pnpm 은 이 node_modules 를 지우기 전에 확인을 묻는다
		await rm(join(content.root, 'node_modules'), { recursive: true, force: true });
		await install(content.root, ['--frozen-lockfile', '--config.enable-global-virtual-store=true']);
		const before = await realpath(join(content.root, 'node_modules/d3-interpolate'));
		expect(before.startsWith(join(content.root, 'node_modules') + sep)).toBe(false);
		const result = await mustBuild(content.root, await newCache());
		expect(Object.keys(result.manifest.scenes)).toContain('lerp-card');
		const real = await realpath(join(content.root, 'node_modules/d3-interpolate'));
		expect(real.startsWith(join(content.root, 'node_modules') + sep)).toBe(true);
	});

	it('세대 폴더가 cacheDir 아래에 있고 내용 폴더에는 node_modules 밖에 새 파일이 없다', async () => {
		const content = await newContent();
		const cache = await newCache();
		const outsideModules = (rel: string): boolean => rel.split(/[/\\]/)[0] === 'node_modules';
		const before = await listFiles(content.root, outsideModules);
		const result = await mustBuild(content.root, cache);
		expect(result.dir).toBe(join(cache, 'generations', result.manifest.id));
		expect(await listFiles(content.root, outsideModules)).toEqual(before);
		// 다 만든 세대 말고는 임시 폴더가 남지 않는다
		expect(await readdir(join(cache, 'generations'))).toEqual([result.manifest.id]);
	});
});
