import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, rmdir, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { normalizePath } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bake, BakeInlineError, BakeOutDirError, UnknownSceneError, type BakeOptions } from '../../scripts/bake/build.ts';
import { BakeMediaError } from '../../scripts/bake/media-plan.ts';
import { DEFAULT_VIDEO_AS } from '../../scripts/bake/video-as.ts';
import type { BakedMediaPayload } from '../../src/lib/engine/baked-media.ts';
import type { MediaRef } from '../../src/lib/scene-kit/types.ts';
import { objectPath, parseManifest, type MediaRecord } from '../../src/lib/server/media/manifest.ts';
import { resolveContentPaths, sceneRoots, type ContentPaths } from '../../vite/content.ts';
import { HUB_ROOT } from '../../vite/paths.ts';
import { collectScenes } from '../../vite/scenes/collect.ts';
import { PROBE_JS_TEXT, TRICKY_TITLE } from '../fixtures/probe-shell/probe-strings.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { closeAllHubs, startHub, type Hub } from '../helpers/hub.ts';

// 장면 목록을 훑은 바로 뒤에 한 번 부를 함수. 훑은 뒤 장면 파일이 링크로 바뀌는 때를 만든다.
const afterScan = vi.hoisted(() => ({ once: undefined as (() => void) | undefined }));
vi.mock('../../vite/scenes/collect.ts', async (importOriginal) => {
	const real = await importOriginal<typeof import('../../vite/scenes/collect.ts')>();
	return {
		...real,
		collectScenes: (...args: Parameters<typeof real.collectScenes>) => {
			const scan = real.collectScenes(...args);
			const f = afterScan.once;
			afterScan.once = undefined;
			f?.();
			return scan;
		}
	};
});

// 굽기가 출력 폴더에 쓴 뒤 그 폴더를 다시 읽는 바로 그때 한 번 부를 함수. 그사이 다른 것(Finder 의 .DS_Store 등)이
// 폴더에 무언가를 넣는 때를 만든다. index.html 이 있는 폴더를 읽을 때만 부른다.
const beforeVerify = vi.hoisted(() => ({ once: undefined as ((dir: string) => void) | undefined }));
vi.mock('node:fs/promises', async (importOriginal) => {
	const real = await importOriginal<typeof import('node:fs/promises')>();
	const { existsSync } = await import('node:fs');
	const { join: joinPath } = await import('node:path');
	const readdir = ((path: unknown, ...rest: unknown[]) => {
		const f = beforeVerify.once;
		if (f && typeof path === 'string' && existsSync(joinPath(path, 'index.html'))) {
			beforeVerify.once = undefined;
			f(path);
		}
		return (real.readdir as (...a: unknown[]) => unknown)(path, ...rest);
	}) as typeof real.readdir;
	return { ...real, readdir, default: { ...real, readdir } };
});

const SHELL = fileURLToPath(new URL('../fixtures/probe-shell/main.ts', import.meta.url));
const FIXTURE_MEDIA = fileURLToPath(new URL('../fixtures/content/media/', import.meta.url));
const RECORDS = parseManifest(await readFile(join(FIXTURE_MEDIA, 'manifest.jsonl'), 'utf8'));
const VIDEO = record('video/mp4');
const IMAGE = record('image/png');
const ref = (r: MediaRecord) => `media:${r.sha256}` as MediaRef;
// media-card 의 그림은 pixels:true 다.
const MEDIA_REFS = [
	{ ref: ref(IMAGE), pixels: true },
	{ ref: ref(VIDEO), pixels: false }
];

function record(type: string): MediaRecord {
	const found = RECORDS.find((r) => r.type === type);
	if (!found) throw new Error(`시험 매체 목록에 ${type} 가 없다`);
	return found;
}

// <script type="application/json" id=…> 의 내용을 JSON.parse 한다.
function readJsonScript(html: string, id: string): unknown {
	const m = new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`).exec(html);
	if (!m) throw new Error(`#${id} 가 없다`);
	return JSON.parse(m[1]!);
}

// 모든 <script …>…</script> 의 본문
function scriptBodies(html: string): string[] {
	return [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
}

function styleBody(html: string): string {
	return /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
}

// 굽은 HTML 에 남으면 안 되는 이 기계의 경로들. 폴더 이름만으로는 재지 않는다. 체크아웃 폴더의 이름은
// 기계마다 다르고(CI 에서는 presentation-hub), 코드에 든 낱말(Symbol.for('presentation-hub.media'))과 겹친다.
async function machinePaths(): Promise<string[]> {
	const forms = new Set<string>();
	const real = async (p: string) => [p, await realpath(p)].map((q) => normalizePath(q).replace(/\/+$/, ''));
	// 허브와 내용의 뿌리: 준 그대로와 실제 경로(macOS 의 /var 와 /private/var). 다른 폴더에서 ../ 로 거슬러 오른
	// 상대 경로는 그 폴더와 뿌리가 / 아래에서 갈라질 때만(기본의 임시 내용 폴더처럼) 끝이 '/' + 뿌리 경로라 여기에 걸린다.
	// 허브 옆에 둔 내용 체크아웃(HUB_TEST_CONTENT)처럼 가까운 조상을 함께 쓰면 '../<폴더 이름>/…' 꼴은 여기서 걸리지 않는다.
	for (const root of [HUB_ROOT, content.root]) for (const p of await real(root)) forms.add(p);
	// 임시 폴더: os.tmpdir() 와 /tmp, 각각 준 그대로와 실제 경로. 굽기의 빌드 뿌리는 tmpdir() 아래의
	// ph-bake-XXXXXX 이므로 이 둘에 든다. /tmp 는 짧은 낱말이라 뒤에 / 를 붙여 그 아래의 경로만 본다.
	for (const dir of [tmpdir(), '/tmp']) for (const p of await real(dir)) forms.add(`${p}/`);
	// 빌드 뿌리의 이름 머리. 우리 코드가 정한 이름이라 체크아웃 폴더의 이름과 무관하다.
	forms.add('ph-bake-');
	return [...forms];
}

function caught(p: Promise<unknown>): Promise<unknown> {
	return p.then(
		() => undefined,
		(e: unknown) => e
	);
}

// 장면 플러그인의 거절. worker 굽기 안의 거절은 다른 플러그인의 오류에 실려 오므로 메시지의 머리로 가린다.
function sceneRejection(e: unknown): string | undefined {
	const errors = (e as { errors?: { message?: string }[] } | undefined)?.errors ?? [];
	const messages = [(e as Error | undefined)?.message, ...errors.map((x) => x.message)];
	return messages.find((m) => m?.includes('장면 import 거절:'));
}

async function exists(path: string): Promise<boolean> {
	return (await stat(path).catch(() => null)) !== null;
}

// 이 시험이 만든 것만 적어 두고 거꾸로 지운다. 내용 뿌리는 실제 내용 리포일 수 있으므로(HUB_TEST_CONTENT)
// 있는 이름은 덮지 않고 실패한다(쓰기는 wx, 폴더는 재귀 없는 mkdir).
class Made {
	private paths: { path: string; dir: boolean }[] = [];

	async dir(path: string): Promise<string> {
		await mkdir(path);
		this.paths.push({ path, dir: true });
		return path;
	}

	async file(path: string, body: string | Buffer): Promise<string> {
		await writeFile(path, body, { flag: 'wx' });
		this.paths.push({ path, dir: false });
		return path;
	}

	// 폴더는 빈 것만 지운다(rmdir). 남이 넣은 것이 있으면 지우지 않고 실패한다.
	async undo(): Promise<void> {
		let first: unknown;
		for (const p of this.paths.splice(0).toReversed()) {
			try {
				await (p.dir ? rmdir(p.path) : rm(p.path, { force: true }));
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== 'ENOENT') first ??= e;
			}
		}
		if (first) throw first;
	}
}

const sceneTs = (id: string) =>
	`import { defineScene, text } from '@presentation-hub/scene-kit';\n\n` +
	`export default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { title: text({ label: '제목' }) } });\n`;

// 8 KiB 를 넘는 PNG. Vite 의 기본 인라인 한도(4 KiB)를 넘어 따로 파일로 나온다.
function bigPng(): Buffer {
	const png = new PNG({ width: 64, height: 64 });
	let x = 1;
	for (let i = 0; i < png.data.length; i++) {
		x = (x * 1103515245 + 12345) >>> 0;
		png.data[i] = x >>> 24;
	}
	return PNG.sync.write(png);
}

let fixture: FixtureContent | undefined;
let content: ContentPaths;
let outParent: string;
let made: Made;

beforeEach(async () => {
	fixture = await copyFixtureContent();
	content = resolveContentPaths(fixture.dir, HUB_ROOT);
	outParent = await mkdtemp(join(tmpdir(), 'ph-bake-out-'));
	made = new Made();
});

afterEach(async () => {
	// 허브가 내용 폴더를 보고 있으므로 먼저 닫고, 만든 것을 지운 뒤 내용 폴더를 되돌린다.
	try {
		await closeAllHubs();
	} finally {
		try {
			await made.undo();
		} finally {
			await rm(outParent, { recursive: true, force: true });
			await fixture?.cleanup();
		}
	}
});

function options(o: Partial<BakeOptions> = {}): BakeOptions {
	return {
		hubRoot: HUB_ROOT,
		content,
		shell: SHELL,
		sceneIds: ['media-card'],
		data: { title: '열과 빛', image: ref(IMAGE), clip: ref(VIDEO) },
		mediaRefs: MEDIA_REFS,
		mode: 'inline',
		outDir: join(outParent, 'out'),
		...o
	};
}

// 장면 폴더 하나를 내용의 scenes/ 에 만든다.
async function writeScene(id: string, files: Record<string, string | Buffer>): Promise<void> {
	const dir = await made.dir(join(content.scenes, id));
	await made.file(join(dir, 'scene.ts'), sceneTs(id));
	for (const [name, body] of Object.entries(files)) await made.file(join(dir, name), body);
}

// 내용 폴더에는 쓰지 않는다. 목록과 두 매체를 그대로 옮긴 매체 폴더를 출력 부모 아래에 따로 만든다.
async function mediaStore(name: string): Promise<string> {
	const media = join(outParent, name);
	await mkdir(media);
	await writeFile(join(media, 'manifest.jsonl'), await readFile(join(content.media, 'manifest.jsonl')));
	for (const r of [IMAGE, VIDEO]) {
		await mkdir(dirname(objectPath(media, r)), { recursive: true });
		await writeFile(objectPath(media, r), await readFile(objectPath(content.media, r)));
	}
	return media;
}

async function devSceneIds(hub: Hub): Promise<string[]> {
	const mod = (await hub.server.ssrLoadModule('virtual:scenes')) as typeof import('virtual:scenes');
	return mod.scenes.map((s) => s.id);
}

describe('output', () => {
	it('inline: writes only index.html with no external script, stylesheet or modulepreload', async () => {
		const out = await bake(options({ data: { title: TRICKY_TITLE } }));
		expect(out.dir).toBe(join(outParent, 'out'));
		expect(await readdir(out.dir)).toEqual(['index.html']);
		expect(out.index).toBe(join(out.dir, 'index.html'));
		expect(out.mediaFiles).toEqual([]);
		const html = await readFile(out.index, 'utf8');
		expect(out.bytes).toBe(Buffer.byteLength(html));

		expect(html).not.toMatch(/<script[^>]+\bsrc=/);
		expect(html).not.toMatch(/<link[^>]+rel="(stylesheet|modulepreload)"/);
		expect(html.match(/<\/script>/g)).toHaveLength(3); // 우리가 연 script 셋만 닫힌다
		expect(html.match(/<\/style>/g)).toHaveLength(1); // 우리가 연 style 하나만 닫힌다
		for (const body of scriptBodies(html)) expect(body).not.toContain('<!--'); // script 안의 <!-- 만 가린다
		expect(readJsonScript(html, 'ph-data')).toEqual({ title: TRICKY_TITLE });
		const media = readJsonScript(html, 'ph-media') as BakedMediaPayload;
		expect(media.videoAs).toBe(DEFAULT_VIDEO_AS);

		// 넣은 글은 가린 꼴로 남는다. 값이 그대로인지는 작업 8이 브라우저에서 본다.
		expect(html).toContain(`<title>${TRICKY_TITLE.replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</title>`);
		expect(styleBody(html)).toContain('<\\/style><!--');
		expect(scriptBodies(html).at(-1)).toContain(PROBE_JS_TEXT.replace('</script', '<\\/script').replace('<!--', '\\x3C!--'));

		// 두 매체 모두 HTML 안에 같은 바이트로 들어간다.
		for (const r of [VIDEO, IMAGE]) {
			const entry = media.table[r.sha256]!;
			expect(entry.type).toBe(r.type);
			expect(entry.url).toBeUndefined();
			expect(Buffer.from(entry.b64!, 'base64').equals(await readFile(objectPath(FIXTURE_MEDIA, r)))).toBe(true);
		}
	});

	it('honours videoAs and leaves no machine paths in the baked HTML', async () => {
		const nodeEnv = process.env.NODE_ENV;
		const out = await bake(options({ videoAs: 'data-url', sceneIds: ['media-card', 'sample-card', 'title'] }));
		// 굽는 동안만 배포용(NODE_ENV=production)으로 두고 되돌린다.
		expect(process.env.NODE_ENV).toBe(nodeEnv);
		const html = await readFile(out.index, 'utf8');
		expect((readJsonScript(html, 'ph-media') as BakedMediaPayload).videoAs).toBe('data-url');
		// Svelte 를 배포용으로 컴파일한다. 개발용 컴파일은 장면 파일의 이름과 경로를 코드에 넣는다.
		expect(html).not.toMatch(/\bScene\.svelte\b/);
		for (const p of await machinePaths()) expect(html.includes(p), p).toBe(false);
	});

	it('folder: copies the video next to index.html and keeps the pixels:true image embedded', async () => {
		const out = await bake(options({ mode: 'folder' }));
		expect((await readdir(out.dir)).toSorted()).toEqual(['index.html', 'media']);
		const name = `${VIDEO.sha256}.mp4`;
		expect(await readdir(join(out.dir, 'media'))).toEqual([name]);
		expect(out.mediaFiles).toEqual([join(out.dir, 'media', name)]);
		const copied = await readFile(join(out.dir, 'media', name));
		expect(copied.equals(await readFile(objectPath(FIXTURE_MEDIA, VIDEO)))).toBe(true);

		const html = await readFile(out.index, 'utf8');
		expect(out.bytes).toBe(Buffer.byteLength(html) + copied.length);
		const { table } = readJsonScript(html, 'ph-media') as BakedMediaPayload;
		expect(table[VIDEO.sha256]).toEqual({ type: 'video/mp4', url: `media/${name}` });
		expect(table[IMAGE.sha256]!.url).toBeUndefined();
		expect(Buffer.from(table[IMAGE.sha256]!.b64!, 'base64').equals(await readFile(objectPath(FIXTURE_MEDIA, IMAGE)))).toBe(true);
	});

	it('bundles listed scenes and leaves out the rest', async () => {
		const withCard = await bake(options({ sceneIds: ['media-card', 'sample-card'], outDir: join(outParent, 'with') }));
		expect(await readFile(withCard.index, 'utf8')).toContain('SAMPLE-CARD-MARKER');
		const without = await bake(options({ sceneIds: ['media-card'], outDir: join(outParent, 'without') }));
		expect(await readFile(without.index, 'utf8')).not.toContain('SAMPLE-CARD-MARKER');
	});
});

describe('with the dev server', () => {
	it('dev server and bake see the same scene list', async () => {
		const hub = await startHub({ content: fixture!.dir });
		const ids = collectScenes(sceneRoots(HUB_ROOT, content)).scenes.map((s) => s.id);
		expect(await devSceneIds(hub)).toEqual(ids);
		expect(ids).toEqual(expect.arrayContaining(['media-card', 'sample-card', 'title']));

		const out = await bake(options({ sceneIds: ids }));
		expect(await readFile(out.index, 'utf8')).toContain('SAMPLE-CARD-MARKER');
	});

	it('bakes a scene added and then edited while the dev server runs', async () => {
		const hub = await startHub({ content: fixture!.dir });
		await writeScene('added-card', { 'Scene.svelte': '<p>처음</p>\n' });
		await expect.poll(() => devSceneIds(hub), { timeout: 15_000 }).toContain('added-card');

		const component = join(content.scenes, 'added-card', 'Scene.svelte');
		await writeFile(component, '<p>고침</p>\n');
		const served = async () => (await hub.server.transformRequest(`/@fs${normalizePath(component)}`))?.code ?? '';
		await expect.poll(served, { timeout: 15_000 }).toContain('고침');

		const out = await bake(options({ sceneIds: ['added-card'], mediaRefs: [] }));
		const html = await readFile(out.index, 'utf8');
		expect(html).toContain('고침');
		expect(html).not.toContain('처음');
	});
});

describe('refusals', () => {
	it('fails with BakeInlineError when a worker would be emitted', async () => {
		await writeScene('probe-bake-worker', {
			'Scene.svelte':
				"<script lang=\"ts\">\n\tconst w = new Worker(new URL('./w.ts', import.meta.url), { type: 'module' });\n</script>\n\n<p>{String(w)}</p>\n",
			'w.ts': "self.postMessage('WORKER-MARKER');\n"
		});
		const o = options({ sceneIds: ['probe-bake-worker'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(err, String(err)).toBeInstanceOf(BakeInlineError);
		expect((err as BakeInlineError).leftovers.some((f) => f.endsWith('.js'))).toBe(true);
		expect(await exists(o.outDir)).toBe(false);
	});

	it('fails with BakeInlineError when an asset file would be emitted', async () => {
		const png = bigPng();
		expect(png.length).toBeGreaterThan(8 * 1024);
		await writeScene('probe-bake-asset', {
			'Scene.svelte':
				"<script lang=\"ts\">\n\tconst u = new URL('./big.png', import.meta.url).href;\n</script>\n\n<img src={u} alt=\"\" />\n",
			'big.png': png
		});
		const o = options({ sceneIds: ['probe-bake-asset'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(err, String(err)).toBeInstanceOf(BakeInlineError);
		expect((err as BakeInlineError).leftovers.some((f) => f.endsWith('.png'))).toBe(true);
		expect(await exists(o.outDir)).toBe(false);
	});

	it.each([
		['the hub', () => join(HUB_ROOT, '.svelte-kit', 'bake-out')],
		['the content folder', () => join(content.root, 'bake-out')],
		['the hub root itself', () => HUB_ROOT]
	])('rejects an outDir inside %s with BakeOutDirError', async (_where, outDir) => {
		const o = options({ outDir: outDir() });
		const before = await exists(o.outDir);
		await expect(bake(o)).rejects.toBeInstanceOf(BakeOutDirError);
		expect(await exists(o.outDir)).toBe(before);
	});

	it('rejects an outDir that already holds files with BakeOutDirError', async () => {
		const outDir = join(outParent, 'used');
		await mkdir(outDir);
		await writeFile(join(outDir, 'keep.txt'), 'keep');
		await expect(bake(options({ outDir }))).rejects.toBeInstanceOf(BakeOutDirError);
		expect(await readdir(outDir)).toEqual(['keep.txt']);
	});

	it('rejects an unknown scene id with UnknownSceneError', async () => {
		const o = options({ sceneIds: ['media-card', 'no-such-scene'] });
		const err = await caught(bake(o));
		expect(err).toBeInstanceOf(UnknownSceneError);
		expect(String(err)).toContain('no-such-scene');
		expect(await exists(o.outDir)).toBe(false);
	});

	it('fails with BakeMediaError.missingFiles when a listed media file is missing on disk', async () => {
		// 내용 폴더에는 쓰지 않는다. 목록은 같고 영상 파일만 없는 매체 폴더를 따로 만든다.
		const media = join(outParent, 'media-without-video');
		await mkdir(media);
		await writeFile(join(media, 'manifest.jsonl'), await readFile(join(content.media, 'manifest.jsonl')));
		await mkdir(join(media, 'objects', IMAGE.sha256.slice(0, 2)), { recursive: true });
		await writeFile(objectPath(media, IMAGE), await readFile(objectPath(content.media, IMAGE)));

		const o = options({ content: { ...content, media } });
		const err = await caught(bake(o));
		expect(err).toBeInstanceOf(BakeMediaError);
		expect((err as BakeMediaError).missingFiles).toEqual([objectPath(media, VIDEO)]);
		expect((err as BakeMediaError).notInManifest).toEqual([]);
		expect(await exists(o.outDir)).toBe(false);
	});

	it('refuses a listed scene file that becomes a link out after the scan', async () => {
		await writeScene('probe-bake-swap', { 'Scene.svelte': '<p>swap</p>\n', 'preview.json': '{}' });
		const preview = join(content.scenes, 'probe-bake-swap', 'preview.json');
		// 굽기가 장면을 고른 뒤, 빌드가 그 파일을 읽기 전에 덱으로 가는 링크로 바꾼다(이 시험이 만든 파일이다).
		afterScan.once = () => {
			rmSync(preview);
			symlinkSync(join(content.decks, 'demo', 'deck.json'), preview);
		};
		const o = options({ sceneIds: ['probe-bake-swap'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(afterScan.once).toBeUndefined();
		expect(sceneRejection(err), String(err)).toContain('virtual:bake-scenes');
		expect(await exists(o.outDir)).toBe(false);
	});

	// 선언된 패키지 이름 뒤에 .. 마디를 달면 exports 가 없는 패키지(pngjs)는 그 패키지 밖의 허브 파일로 풀린다.
	// 막지 않으면 허브 뿌리의 파일이 구운 파일에 글 그대로 들어간다.
	it('refuses a declared package import that climbs out of the package and writes nothing', async () => {
		await writeScene('probe-bake-climb', {
			'Scene.svelte': "<script lang=\"ts\">\n\timport text from 'pngjs/../../AGENTS.md?raw';\n</script>\n\n<p>{text}</p>\n"
		});
		const o = options({ sceneIds: ['probe-bake-climb'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(sceneRejection(err), String(err)).toContain('장면 import 거절: probe-bake-climb: pngjs/../../AGENTS.md?raw');
		expect(await exists(o.outDir)).toBe(false);
		expect(await readdir(outParent)).toEqual([]);
	});

	// 출력 폴더를 검사한 뒤 쓰기 전에 다른 것이 같은 이름을 만들면 굽기는 실패한다. 그때 지우는 것은 이 굽기가
	// 만든 것뿐이어야 한다. 장면 목록을 훑은 때는 검사 뒤, 쓰기 전이다.
	it.each([
		['an index.html', 'index.html', ['index.html']],
		['a media/ folder with a file in it', join('media', 'keep.txt'), ['media']]
	])('keeps %s that appears in the output folder after the check, and removes only what it wrote', async (_what, theirs, left) => {
		// folder 라 영상을 media/ 에 복사한다. index.html 이 막히면 굽기는 media/ 와 복사본을 이미 만든 뒤다.
		const o = options({ mode: 'folder' });
		const file = join(o.outDir, theirs);
		afterScan.once = () => {
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, 'theirs');
		};
		const err = await caught(bake(o));
		expect(afterScan.once).toBeUndefined();
		expect((err as NodeJS.ErrnoException).code, String(err)).toBe('EEXIST');
		expect(await readdir(o.outDir)).toEqual(left);
		expect(await readFile(file, 'utf8')).toBe('theirs');
		expect(await readdir(dirname(file))).toEqual([basename(file)]);
	});

	it('removes the folders it made, parents included, when a copy fails', async () => {
		// 따로 만든 매체 폴더에서 훑은 뒤 영상 파일을 지운다.
		const media = await mediaStore('media-copy');
		const o = options({ content: { ...content, media }, mode: 'folder', outDir: join(outParent, 'deep', 'out') });
		afterScan.once = () => rmSync(objectPath(media, VIDEO));
		const err = await caught(bake(o));
		expect(afterScan.once).toBeUndefined();
		expect((err as NodeJS.ErrnoException).code, String(err)).toBe('ENOENT');
		expect(await readdir(outParent)).toEqual(['media-copy']);
	});

	// 쓴 뒤 출력 폴더를 다시 읽을 때 남의 것이 들어와 있으면 굽기는 실패한다. 그때도 이 굽기가 쓴 것만 지우고
	// 남의 것은 둔다. 그래야 같은 폴더로 다시 구울 수 있다.
	it('removes what it wrote when the final listing finds a stranger, and leaves the stranger', async () => {
		const o = options({ mode: 'folder' });
		beforeVerify.once = (dir) => writeFileSync(join(dir, '.DS_Store'), 'theirs');
		const err = await caught(bake(o));
		expect(beforeVerify.once).toBeUndefined();
		expect(err, String(err)).toBeInstanceOf(BakeOutDirError);
		expect(await readdir(o.outDir)).toEqual(['.DS_Store']);
		expect(await readFile(join(o.outDir, '.DS_Store'), 'utf8')).toBe('theirs');
	});

	describe('media files', () => {
		// 매체 목록의 해시 이름 파일이 매체 폴더 밖을 가리키는 링크다. 링크가 가리키는 파일은 바이트가 같아 해시는 맞는다.
		it.each(['inline', 'folder'] as const)('refuses a media object that links out of the media store (%s)', async (mode) => {
			const media = await mediaStore('store');
			const elsewhere = join(outParent, 'elsewhere.mp4');
			await writeFile(elsewhere, await readFile(objectPath(content.media, VIDEO)));
			await rm(objectPath(media, VIDEO));
			await symlink(elsewhere, objectPath(media, VIDEO));
			const o = options({ content: { ...content, media }, mode });
			const err = await caught(bake(o));
			expect(err, String(err)).toBeInstanceOf(BakeMediaError);
			expect((err as BakeMediaError).outsideStore).toEqual([objectPath(media, VIDEO)]);
			expect((err as BakeMediaError).hashMismatch).toEqual([]);
			expect(await exists(o.outDir)).toBe(false);
		});

		// 확인한 뒤 빌드하는 사이에 영상 파일의 바이트가 바뀐다. 넣는 것은 해시를 잰 바로 그 바이트다.
		it('inline: embeds the bytes it hashed even if the file changes during the build', async () => {
			const media = await mediaStore('store');
			const o = options({ content: { ...content, media } });
			afterScan.once = () => writeFileSync(objectPath(media, VIDEO), 'swapped');
			const out = await bake(o);
			expect(afterScan.once).toBeUndefined();
			const { table } = readJsonScript(await readFile(out.index, 'utf8'), 'ph-media') as BakedMediaPayload;
			const embedded = Buffer.from(table[VIDEO.sha256]!.b64!, 'base64');
			expect(embedded.equals(await readFile(objectPath(FIXTURE_MEDIA, VIDEO)))).toBe(true);
		});

		// 복사한 것을 다시 재어 매체 목록의 해시와 다르면 거절하고, 이 굽기가 쓴 것을 지운다.
		it('folder: refuses a copy whose bytes changed after the check, and leaves nothing behind', async () => {
			const media = await mediaStore('store');
			const o = options({ content: { ...content, media }, mode: 'folder', outDir: join(outParent, 'deep', 'out') });
			afterScan.once = () => writeFileSync(objectPath(media, VIDEO), 'swapped');
			const err = await caught(bake(o));
			expect(afterScan.once).toBeUndefined();
			expect(err, String(err)).toBeInstanceOf(BakeMediaError);
			expect((err as BakeMediaError).hashMismatch).toEqual([objectPath(media, VIDEO)]);
			expect(await readdir(outParent)).toEqual(['store']);
		});

		it.each(['inline', 'folder'] as const)('refuses a media object whose bytes do not match its hash (%s)', async (mode) => {
			const media = await mediaStore('store');
			await writeFile(objectPath(media, VIDEO), await readFile(objectPath(content.media, IMAGE)));
			const o = options({ content: { ...content, media }, mode });
			const err = await caught(bake(o));
			expect(err, String(err)).toBeInstanceOf(BakeMediaError);
			expect((err as BakeMediaError).hashMismatch).toEqual([objectPath(media, VIDEO)]);
			expect((err as BakeMediaError).outsideStore).toEqual([]);
			expect(await exists(o.outDir)).toBe(false);
		});
	});

	// 출력 폴더의 경로에 ? 가 든 링크가 있다. 질의를 떼는 경로 풀기로 보면 링크 앞에서 끊겨 허브 밖으로 보인다.
	it.each([
		['the link itself', (link: string) => link],
		['a folder that does not exist yet under the link', (link: string) => join(link, 'out')]
	])('refuses an outDir that is %s whose name has ? and points into the hub', async (_where, outDir) => {
		const target = await mkdtemp(join(HUB_ROOT, '.svelte-kit', 'ph-bake-probe-'));
		try {
			const link = join(outParent, 'into-hub?q');
			await symlink(target, link);
			const err = await caught(bake(options({ outDir: outDir(link) })));
			expect(err, String(err)).toBeInstanceOf(BakeOutDirError);
			expect(await readdir(target)).toEqual([]);
		} finally {
			await rm(target, { recursive: true, force: true });
		}
	});

	// 검사한 뒤 빌드하는 사이에 출력 폴더의 자리가 허브로 가는 링크로 바뀐다. 쓰기 바로 앞에서 다시 본다.
	it('refuses an outDir that becomes a link into the hub after the check', async () => {
		const target = await mkdtemp(join(HUB_ROOT, '.svelte-kit', 'ph-bake-probe-'));
		try {
			const o = options();
			afterScan.once = () => symlinkSync(target, o.outDir);
			const err = await caught(bake(o));
			expect(afterScan.once).toBeUndefined();
			expect(err, String(err)).toBeInstanceOf(BakeOutDirError);
			expect(await readdir(target)).toEqual([]);
		} finally {
			await rm(target, { recursive: true, force: true });
		}
	});

	// Vite 의 worker 로더는 ?worker 를 정확한 꼴로만 알아보고, ?worker-x 같은 질의의 파일은 보통 JS 로 묶어 그 안의
	// new URL(…, import.meta.url) 도 푼다. 질의 끝의 .css 는 Vite 의 css 플러그인을 부른다. 장면 import 의 질의는
	// 허용 목록의 꼴 그대로만이므로, 이런 질의는 파일을 읽기 전에 이름으로 거절한다.
	it.each(['?worker-x', '?worker.x', '?sharedworker-x', '?raw-x', '?url-x', '?x.css', '?worker-x.css'])(
		'refuses by name a helper imported with %s that reaches outside its folder by new URL',
		async (query) => {
			const deckDir = await made.dir(join(content.decks, 'probe-query'));
			await made.file(join(deckDir, 'deck.json'), JSON.stringify({ id: 'probe-query', marker: 'QUERY-BOUNDARY-MARKER' }));
			await writeScene('probe-bake-query', {
				'Scene.svelte': `<script lang="ts">\n\timport u from './helper.js${query}';\n</script>\n\n<p>{String(u)}</p>\n`,
				'helper.js': "export default new URL('../../decks/probe-query/deck.json', import.meta.url).href;\n"
			});
			const o = options({ sceneIds: ['probe-bake-query'], mediaRefs: [] });
			const err = await caught(bake(o));
			expect(sceneRejection(err), String(err)).toContain(`장면 import 거절: probe-bake-query: ./helper.js${query} — 질의는`);
			expect(await exists(o.outDir)).toBe(false);
		}
	);

	// Vite 는 확장자가 없는 파일을 JavaScript 로 묶는다. 장면은 확장자가 없는 파일을 부르지 않는다.
	it('refuses by name an extensionless helper (one that uses import.meta.glob)', async () => {
		await writeScene('probe-bake-glob-noext', {
			'Scene.svelte': "<script lang=\"ts\">\n\timport names from './helper';\n</script>\n\n<p>{String(names)}</p>\n",
			helper: "export default Object.keys(import.meta.glob('../../decks/*/deck.json'));\n"
		});
		const o = options({ sceneIds: ['probe-bake-glob-noext'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(sceneRejection(err), String(err)).toContain('장면 import 거절: probe-bake-glob-noext: ./helper — ');
		expect(sceneRejection(err)).toContain('확장자 없음');
		expect(await exists(o.outDir)).toBe(false);
	});

	// new Worker(new URL()) 의 첫 파일은 import 가 아니라 resolveId 를 거치지 않는다. Vite 는 질의를 뗀 그 파일을 worker 로
	// 따로 굽는다. 장면이 쓰지 않는 종류의 파일이면 훅이 거절한다.
	it('refuses an extensionless worker made by new Worker(new URL())', async () => {
		await writeScene('probe-bake-worker-noext', {
			'Scene.svelte':
				"<script lang=\"ts\">\n\tconst w = new Worker(new URL('./helper', import.meta.url), { type: 'module' });\n</script>\n\n<p>{String(w)}</p>\n",
			helper: "self.postMessage(Object.keys(import.meta.glob('../../decks/*/deck.json')));\n"
		});
		const o = options({ sceneIds: ['probe-bake-worker-noext'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(sceneRejection(err), String(err)).toContain('장면 import 거절: probe-bake-worker-noext: helper');
		expect(await exists(o.outDir)).toBe(false);
	});

	// worker 의 첫 파일은 코드여야 한다. 그림 파일을 worker 로 부르면 Vite 는 그 그림의 주소를 내보내는 모듈을 짓는다.
	it('refuses a worker entry that is not code', async () => {
		await writeScene('probe-bake-worker-png', {
			'Scene.svelte':
				"<script lang=\"ts\">\n\tconst w = new Worker(new URL('./a.png', import.meta.url), { type: 'module' });\n</script>\n\n<p>{String(w)}</p>\n",
			'a.png': Buffer.from('89504e470d0a1a0a', 'hex')
		});
		const o = options({ sceneIds: ['probe-bake-worker-png'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(sceneRejection(err), String(err)).toContain('장면 import 거절: probe-bake-worker-png: a.png');
		expect(await exists(o.outDir)).toBe(false);
	});

	// CSS Modules 파일(*.module.css)은 장면에서 쓰지 않는다. Vite 의 CSS Modules 는 composes … from 의 파일을 장면 검사 없이
	// 읽어 구운 스타일에 넣는다. @value 를 먼저 펼치므로 글만 보는 검사로는 막을 수 없는 꼴도 있다(둘째 줄).
	it.each([
		['composes from an outside file', ".a {\n\tcomposes: x from '../../decks/probe-bake-composes/outside.css';\n}\n"],
		['an @value that expands into a file import', '@value f: from;\n.a {\n\tcomposes: x f "../../decks/probe-bake-composes/outside.css";\n}\n']
	])('refuses a CSS Modules file with %s and bakes nothing', async (_form, body) => {
		const MARKER = 'BAKE-COMPOSES-MARKER';
		const deckDir = await made.dir(join(content.decks, 'probe-bake-composes'));
		await made.file(join(deckDir, 'outside.css'), `.x {\n\tfont-family: "${MARKER}";\n}\n`);
		await writeScene('probe-bake-composes', {
			'Scene.svelte': "<script lang=\"ts\">\n\timport m from './m.module.css';\n</script>\n\n<p class={m.a}>c</p>\n",
			'm.module.css': body
		});
		const o = options({ sceneIds: ['probe-bake-composes'], mediaRefs: [] });
		const err = await caught(bake(o));
		if (!err) expect(await readFile(join(o.outDir, 'index.html'), 'utf8')).not.toContain(MARKER);
		expect(sceneRejection(err), String(err)).toContain('장면 import 거절: probe-bake-composes: ./m.module.css — CSS Modules 파일');
		expect(await exists(o.outDir)).toBe(false);
	});

	// .css?url 은 개발 서버에서는 돌지만, 굽기는 HTML 밖에 스타일시트가 따로 나오므로 거절한다(AGENTS.md).
	it('fails with BakeInlineError when a stylesheet is imported with ?url', async () => {
		await writeScene('probe-bake-css-url', {
			'Scene.svelte': "<script lang=\"ts\">\n\timport u from './u.css?url';\n</script>\n\n<p>{u}</p>\n",
			'u.css': '.u {\n\tcolor: red;\n}\n'
		});
		const o = options({ sceneIds: ['probe-bake-css-url'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(err, String(err)).toBeInstanceOf(BakeInlineError);
		expect((err as BakeInlineError).leftovers.some((f) => f.endsWith('.css'))).toBe(true);
		expect(await exists(o.outDir)).toBe(false);
	});

	// Vite 는 키만 쓰는 import.meta.glob 을 import 없이 파일 이름의 글자로 바꾼다. 그러면 resolveId 가 그 이름을
	// 보지 못해 장면 뿌리 밖의 파일 이름이 구운 파일에 남는다.
	it('refuses import.meta.glob, including the keys-only form', async () => {
		await writeScene('probe-bake-glob', {
			'Scene.svelte':
				"<script lang=\"ts\">\n\tconst names = Object.keys(import.meta.glob('../../decks/*/deck.json'));\n</script>\n\n<p>{names.join(',')}</p>\n"
		});
		const o = options({ sceneIds: ['probe-bake-glob'], mediaRefs: [] });
		const err = await caught(bake(o));
		expect(sceneRejection(err), String(err)).toContain('장면 import 거절: probe-bake-glob: import.meta.glob');
		expect(await exists(o.outDir)).toBe(false);
	});

	it('fails with BakeMediaError.notInManifest when a reference is not in the media list', async () => {
		const missing = `media:${'0'.repeat(64)}` as MediaRef;
		const err = await caught(bake(options({ mediaRefs: [...MEDIA_REFS, { ref: missing, pixels: false }] })));
		expect(err).toBeInstanceOf(BakeMediaError);
		expect((err as BakeMediaError).notInManifest).toEqual(['0'.repeat(64)]);
	});

	// 장면 플러그인은 Vite 내부 주소(/@vite/·/@id/)를 이름으로 거른다. 그 머리를 단 주소가 덱 파일로 풀리면
	// 실제 경로 검사를 건너뛰어 덱이 구운 파일에 들어간다.
	describe('Vite internal prefixes', () => {
		const MARKER = 'DECK-BOUNDARY-MARKER';
		// 굽기의 뿌리가 어디든 파일 시스템의 뿌리까지 올라간 뒤 덱 파일로 내려가는 상대 경로
		const climb = (file: string) => `${'../'.repeat(64)}${file.slice(1)}`;

		it.each([
			['/@vite/ climbing to decks/', (deck: string) => `/@vite/${climb(deck)}`],
			['/@id/ with the absolute path of a decks/ file', (deck: string) => `/@id/${deck}`],
			['/@id/ climbing to decks/', (deck: string) => `/@id/${climb(deck)}`]
		])('refuses a scene import through %s and puts no deck content in any output', async (_form, spec) => {
			const deckDir = await made.dir(join(content.decks, 'probe-boundary'));
			const deck = await made.file(join(deckDir, 'deck.json'), JSON.stringify({ id: 'probe-boundary', marker: MARKER }));
			await writeScene('probe-bake-prefix', {
				'Scene.svelte': `<script lang="ts">\n\timport deck from ${JSON.stringify(spec(deck))};\n</script>\n\n<p>{JSON.stringify(deck)}</p>\n`
			});
			const o = options({ sceneIds: ['probe-bake-prefix'], mediaRefs: [] });
			const err = await caught(bake(o));
			expect(sceneRejection(err), String(err)).toBeDefined();
			expect(await exists(o.outDir)).toBe(false);
			expect(await readdir(outParent)).toEqual([]);
		});
	});
});
