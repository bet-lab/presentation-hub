import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	bake,
	type BakedMediaJson,
	type BakeJson,
	type BakeRequestJson,
	type BuildSingleFile,
	type ReadMedia
} from '../../src/slices/bake/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type ListScenes } from '../../src/slices/stage-build/index.server.ts';
import type { BakedMediaJson as StageBakedMediaJson } from '../../src/slices/stage/index.ts';
import { bakeProbe, buildPort, probeRequest, type ProbeOptions } from '../helpers/bake-probe.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { PROBE_IMAGE, PROBE_VIDEO, readFixtureMedia } from '../helpers/media.ts';

// 굽기를 실제 빌더(buildSingleFile)와 시험용 셸로 돌린다. 내용은 리포 밖 복사본 하나를 함께 쓰고,
// 구운 파일은 시험마다 새 출력 폴더에 둔다. 포트의 실패를 보는 시험은 빌드를 흉내 낸 포트로 돈다.

const VIDEO = PROBE_VIDEO.slice('media:'.length);
const IMAGE = PROBE_IMAGE.slice('media:'.length);

// 두 슬라이스가 따로 적은 구운 매체 표의 꼴이 같다. 다르면 타입 검사(pnpm check)가 이 줄에서 실패한다
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const sameMediaShape: Same<BakedMediaJson, StageBakedMediaJson> = true;

let content: FixtureContent;
let cache: { dir: string; cleanup(): Promise<void> };
let outs: { dir: string; cleanup(): Promise<void> };
let count = 0;

beforeAll(async () => {
	content = await copyFixtureContent();
	cache = await tempDir('ph-bake-cache-');
	outs = await tempDir('ph-bake-out-');
});

afterAll(async () => {
	await outs?.cleanup();
	await cache?.cleanup();
	await content?.cleanup();
});

/** 아직 없는 출력 폴더 */
const newOutDir = (): string => {
	count += 1;
	return join(outs.dir, `out-${count}`);
};

const settings = () => ({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir });

/** 시험용 셸을 실제 빌더로 굽는다 */
async function realBake(o: ProbeOptions, listScenes?: ListScenes): Promise<{ dir: string; result: BakeJson }> {
	const dir = newOutDir();
	const result = await bake(probeRequest(o, dir), {
		build: buildPort(settings(), listScenes),
		readMedia: readFixtureMedia(content.root)
	});
	return { dir, result };
}

/** 빌드를 흉내 낸 포트. 불린 횟수를 센다 */
function stubBuild(over: { leftovers?: string[]; js?: string } = {}): BuildSingleFile & { calls: number } {
	const port = Object.assign(
		async () => {
			port.calls += 1;
			const js = over.js ?? 'globalThis.baked = 1;';
			return { ok: true as const, js, css: 'p { color: red; }', leftovers: over.leftovers ?? [] };
		},
		{ calls: 0 }
	);
	return port;
}

const stubRequest = (outDir: string, over: Partial<BakeRequestJson> = {}): BakeRequestJson => ({
	...probeRequest({ mode: 'folder', inlineVideo: 'data' }, outDir),
	...over
});

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const exists = async (path: string): Promise<boolean> => (await stat(path).catch(() => null)) !== null;

// ---------- 구운 HTML 읽기 ----------

type Element = { name: string; attrs: string; text: string };

/**
 * 구운 HTML 의 요소를 HTML 파서처럼 읽는다. script·style 의 내용은 그 요소를 닫는 첫 태그까지다.
 * 가린 글에는 <!-- 가 없으므로 파서의 이스케이프 상태는 생기지 않는다. 그 상태를 실제 파서로 보는 것은 단위 시험이다.
 */
function readElements(html: string): Element[] {
	const out: Element[] = [];
	const tag = /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
	for (let m = tag.exec(html); m !== null; m = tag.exec(html)) {
		const name = (m[1] ?? '').toLowerCase();
		const attrs = m[2] ?? '';
		if (name !== 'script' && name !== 'style') {
			out.push({ name, attrs, text: '' });
			continue;
		}
		const start = m.index + m[0].length;
		const end = html.slice(start).search(new RegExp(`</${name}`, 'i'));
		if (end < 0) throw new Error(`${name} 요소가 닫히지 않는다`);
		out.push({ name, attrs, text: html.slice(start, start + end) });
		tag.lastIndex = start + end;
	}
	return out;
}

const isJsonScript = (e: Element): boolean => e.name === 'script' && /\btype="application\/json"/.test(e.attrs);

/** 실행 코드가 든 script 요소 */
const codeScripts = (html: string): Element[] => readElements(html).filter((e) => e.name === 'script' && !isJsonScript(e));

type PhData = { data: unknown; media: Record<string, unknown> };

function readPhData(html: string): PhData {
	const found = readElements(html).filter((e) => isJsonScript(e) && /\bid="ph-data"/.test(e.attrs));
	expect(found).toHaveLength(1);
	return JSON.parse(found[0]?.text ?? '');
}

const readHtml = async (dir: string, result: BakeJson): Promise<string> => {
	if (!result.ok) throw new Error(`굽기가 실패했다: ${JSON.stringify(result.errors)}`);
	return readFile(join(dir, result.html), 'utf8');
};

// ---------- 구운 매체 풀기 ----------

/** 매체 하나를 넣은 꼴과 형식, 그리고 풀어 낸 바이트의 sha256 */
type Embedded =
	| { form: 'blob' | 'data'; type: string; sha256: string }
	| { form: 'side'; url: string; sha256: string };

const blobOf = (type: string, hash: string): Embedded => ({ form: 'blob', type, sha256: hash });
const dataOf = (type: string, hash: string): Embedded => ({ form: 'data', type, sha256: hash });
const sideOf = (extension: string, hash: string): Embedded => ({ form: 'side', url: `media/${hash}.${extension}`, sha256: hash });

/** base64 를 푼다. 다시 쓴 글이 원래 글과 같아야 한다(빈 글이나 잘린 글을 받아 주지 않는다) */
function decodeBase64(text: string): Buffer {
	const bytes = Buffer.from(text, 'base64');
	expect(bytes.toString('base64')).toBe(text);
	return bytes;
}

/**
 * ph-data 의 매체 표를 매체마다 풀어 낸다. blob 과 data URL 은 base64 를 풀고, 옆 파일은 구운 폴더에서 읽는다.
 * 견주는 쪽은 sha256 을 열쇠와 맞춘다. 바이트가 비거나 다른 매체의 것이면 여기서 드러난다.
 */
async function decodeMedia(dir: string, media: Record<string, unknown>): Promise<Record<string, Embedded>> {
	const out: Record<string, Embedded> = {};
	for (const [key, entry] of Object.entries(media)) {
		if (typeof entry !== 'object' || entry === null) throw new Error(`매체 표의 칸이 객체가 아니다: ${key}`);
		const fields = Object.keys(entry).sort().join(',');
		if (fields === 'base64,type' && 'base64' in entry && 'type' in entry) {
			const { base64, type } = entry;
			if (typeof base64 !== 'string' || typeof type !== 'string') throw new Error(`blob 칸의 꼴이 틀렸다: ${key}`);
			out[key] = { form: 'blob', type, sha256: sha256(decodeBase64(base64)) };
			continue;
		}
		const url = fields === 'url' && 'url' in entry && typeof entry.url === 'string' ? entry.url : null;
		if (url === null) throw new Error(`매체 표의 칸이 { url } 도 { type, base64 } 도 아니다: ${key}`);
		const data = /^data:([^;,]+);base64,(.*)$/s.exec(url);
		if (data !== null) out[key] = { form: 'data', type: data[1] ?? '', sha256: sha256(decodeBase64(data[2] ?? '')) };
		else out[key] = { form: 'side', url, sha256: sha256(await readFile(join(dir, url))) };
	}
	return out;
}

/** 구운 결과를 읽어 매체 표를 풀어 낸다 */
const bakedMedia = async (dir: string, result: BakeJson): Promise<Record<string, Embedded>> =>
	decodeMedia(dir, readPhData(await readHtml(dir, result)).media);

describe('bake', () => {
	it('bake 와 stage 가 적은 구운 매체 표의 꼴이 같다', () => {
		expect(sameMediaShape).toBe(true);
	});

	it('inline: 결과가 HTML 한 파일이고 <script src>, <link rel=stylesheet>, import( 주소가 없다', async () => {
		const { dir, result } = await realBake({ mode: 'inline', inlineVideo: 'blob' });
		expect(result).toEqual({ ok: true, html: 'index.html', files: ['index.html'] });
		expect(await listFiles(dir)).toEqual(['index.html']);
		const html = await readHtml(dir, result);
		const elements = readElements(html);
		expect(elements.filter((e) => e.name === 'link')).toEqual([]);
		expect(elements.filter((e) => e.name === 'script' && /\bsrc\s*=/i.test(e.attrs))).toEqual([]);
		const [code] = codeScripts(html);
		expect(code?.text.length).toBeGreaterThan(0);
		expect(code?.text).not.toMatch(/\bimport\s*\(/);
		expect(code?.text).not.toMatch(/\bimport\s*["'{*]/);
		// 매체는 모두 HTML 안에 든다. 영상은 blob 으로 넣으므로 바이트와 형식만 적고, 그림은 data URL 이다
		expect(await decodeMedia(dir, readPhData(html).media)).toEqual({
			[VIDEO]: blobOf('video/mp4', VIDEO),
			[IMAGE]: dataOf('image/png', IMAGE)
		});
		expect(html).not.toContain('blob:');
		// 기기의 경로가 구운 파일에 실리지 않는다
		for (const path of [HUB, content.root, cache.dir, outs.dir]) expect(html).not.toContain(path);
	});

	it('구운 HTML 의 <style> 글은 실제 빌드가 낸 CSS 와 글자까지 같다(CSS 는 바꾸지 않는다)', async () => {
		const real = buildPort(settings());
		let built: string | undefined;
		const build: BuildSingleFile = async (req) => {
			const out = await real(req);
			if (out.ok) built = out.css;
			return out;
		};
		const dir = newOutDir();
		const result = await bake(probeRequest({ mode: 'inline', inlineVideo: 'data' }, dir), {
			build,
			readMedia: readFixtureMedia(content.root)
		});
		const styles = readElements(await readHtml(dir, result)).filter((e) => e.name === 'style');
		expect(built?.length).toBeGreaterThan(0);
		expect(styles.map((e) => e.text)).toEqual([built]);
	});

	it('실제 빌드(lightningcss)는 CSS 이스케이프 \\3c 를 </style 로 되돌리므로, 그렇게 적은 장면은 unsafe-style 로 실패하고 말이 다른 꼴을 권한다', async () => {
		const sceneTs = `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'style-escape', version: 1, name: '이스케이프', kind: 'slide', props: {} });\n`;
		// Svelte 의 <style> 블록에는 </style 을 쓸 수 없으므로 작성자는 \3c 로 적기 쉽다
		const sceneSvelte = '<p class="a"></p>\n\n<style>\n\t.a::before {\n\t\tcontent: "\\3c /style>";\n\t}\n</style>\n';
		const failed = await bakeProbe({
			mode: 'inline',
			inlineVideo: 'data',
			scene: 'style-escape',
			extraScenes: { 'style-escape': { 'scene.ts': sceneTs, 'Scene.svelte': sceneSvelte } }
		}).then(
			// 굽기가 거절하지 않고 구웠으면 구운 폴더를 지우고 아래에서 실패한다
			async (baked) => {
				await baked.cleanup();
				return null;
			},
			(error: unknown) => (error instanceof Error ? error.message : String(error))
		);
		const errors: unknown = JSON.parse(failed?.slice(failed.indexOf('[')) ?? 'null');
		expect(errors).toEqual([
			{
				rule: 'unsafe-style',
				message: expect.stringMatching(/\(줄:칸 1:\d+\): 「.*content:"<\/style>".*」.*"<" "\/style>".*%3C/)
			}
		]);
	});

	it('folder: index.html 과 media/<sha256>.mp4 가 있고 pixels 그림은 HTML 안에 있다', async () => {
		const { dir, result } = await realBake({ mode: 'folder', inlineVideo: 'data' });
		const side = `media/${VIDEO}.mp4`;
		expect(result).toEqual({ ok: true, html: 'index.html', files: ['index.html', side] });
		expect(await listFiles(dir)).toEqual(['index.html', side]);
		expect(await bakedMedia(dir, result)).toEqual({
			[VIDEO]: sideOf('mp4', VIDEO),
			[IMAGE]: dataOf('image/png', IMAGE)
		});
	});

	it('blob 으로 구워도 PNG 는 data URL 이고, 네 가지 굽는 법 모두 넣은 매체를 풀면 sha256 이 열쇠와 같다', async () => {
		// inlineVideo 는 영상에만 쓴다. 그림은 inline 이면 늘 data URL 이고, folder 면 pixels 가 정한다
		const cases: [Pick<BakeRequestJson, 'mode' | 'inlineVideo'>, Record<string, Embedded>][] = [
			[{ mode: 'inline', inlineVideo: 'blob' }, { [VIDEO]: blobOf('video/mp4', VIDEO), [IMAGE]: dataOf('image/png', IMAGE) }],
			[{ mode: 'inline', inlineVideo: 'data' }, { [VIDEO]: dataOf('video/mp4', VIDEO), [IMAGE]: dataOf('image/png', IMAGE) }],
			[{ mode: 'folder', inlineVideo: 'blob' }, { [VIDEO]: sideOf('mp4', VIDEO), [IMAGE]: dataOf('image/png', IMAGE) }],
			[{ mode: 'folder', inlineVideo: 'data' }, { [VIDEO]: sideOf('mp4', VIDEO), [IMAGE]: dataOf('image/png', IMAGE) }]
		];
		for (const [how, expected] of cases) {
			const dir = newOutDir();
			const result = await bake(stubRequest(dir, how), { build: stubBuild(), readMedia: readFixtureMedia(content.root) });
			expect(await bakedMedia(dir, result), JSON.stringify(how)).toEqual(expected);
		}
	});

	it('ReadMedia 가 버퍼 하나(Uint8Array, Buffer)를 돌려 써도 매체마다 제 바이트로 굽는다', async () => {
		const real = readFixtureMedia(content.root);
		const sizes = await Promise.all([VIDEO, IMAGE].map(async (hash) => (await real(hash))?.bytes.length ?? 0));
		const size = Math.max(...sizes);
		// 읽을 때마다 같은 버퍼의 앞쪽에 덮어쓰고 그 앞쪽을 가리키는 보기를 준다. Buffer 의 보기는 slice 해도 복사되지 않는다
		const reusing = (shared: Uint8Array): ReadMedia => async (hash) => {
			const found = await real(hash);
			if (found === null) return null;
			shared.set(found.bytes);
			return { bytes: shared.subarray(0, found.bytes.length), type: found.type };
		};
		const cases: [Pick<BakeRequestJson, 'mode' | 'inlineVideo'>, Record<string, Embedded>][] = [
			[{ mode: 'inline', inlineVideo: 'data' }, { [VIDEO]: dataOf('video/mp4', VIDEO), [IMAGE]: dataOf('image/png', IMAGE) }],
			[{ mode: 'folder', inlineVideo: 'data' }, { [VIDEO]: sideOf('mp4', VIDEO), [IMAGE]: dataOf('image/png', IMAGE) }]
		];
		for (const shared of [new Uint8Array(size), Buffer.alloc(size)]) {
			for (const [how, expected] of cases) {
				const dir = newOutDir();
				const result = await bake(stubRequest(dir, how), { build: stubBuild(), readMedia: reusing(shared) });
				expect(await bakedMedia(dir, result), `${shared.constructor.name} ${JSON.stringify(how)}`).toEqual(expected);
			}
		}
	});

	it('빌드한 JS 가 모듈로 파싱되지 않으면 가릴 것이 없어도 unsafe-script 로 실패하고 outDir 에 아무것도 쓰지 않는다', async () => {
		const dir = newOutDir();
		await mkdir(dir);
		const result = await bake(stubRequest(dir), {
			build: stubBuild({ js: 'export const = 1;' }),
			readMedia: readFixtureMedia(content.root)
		});
		expect(result).toEqual({ ok: false, errors: [{ rule: 'unsafe-script', message: expect.any(String) }] });
		expect(await readdir(dir)).toEqual([]);
		expect((await readdir(outs.dir)).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it.skipIf(process.platform === 'win32')(
		'outDir 이 이 기기의 절대 경로가 아니면(POSIX 의 C:\\…) request-invalid 이고 아무 폴더도 만들지 않는다',
		async () => {
			const outDir = `C:\\ph-bake-${randomUUID()}`;
			expect(isAbsolute(outDir)).toBe(false);
			// 요청을 받아 버리면 매체를 읽는 데서 멈춘다. 그래서 고치기 전에도 시험이 폴더를 남기지 않는다
			const build = stubBuild();
			const result = await bake(stubRequest(outDir), { build, readMedia: async () => null });
			expect(result).toEqual({
				ok: false,
				errors: [{ rule: 'request-invalid', message: expect.stringContaining('outDir') }]
			});
			expect(build.calls).toBe(0);
			expect(await exists(resolve(outDir))).toBe(false);
		}
	);

	it('leftovers 가 하나라도 있으면 leftover-asset 으로 실패하고 outDir 에 아무것도 쓰지 않는다', async () => {
		const dir = newOutDir();
		await mkdir(dir);
		const build = stubBuild({ leftovers: ['assets/texture-1a2b.png'] });
		const result = await bake(stubRequest(dir), { build, readMedia: readFixtureMedia(content.root) });
		expect(build.calls).toBe(1);
		expect(result).toEqual({
			ok: false,
			errors: [{ rule: 'leftover-asset', message: expect.stringContaining('assets/texture-1a2b.png') }]
		});
		expect(await readdir(dir)).toEqual([]);
		// 쓰다 만 임시 폴더도 남지 않는다
		expect((await readdir(outs.dir)).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('ReadMedia 가 준 바이트의 sha256 이 다르면 media-hash-mismatch 다', async () => {
		const real = readFixtureMedia(content.root);
		const readMedia: ReadMedia = async (hash) => {
			const found = await real(hash);
			return found !== null && hash === VIDEO ? { ...found, bytes: new Uint8Array([...found.bytes, 0]) } : found;
		};
		const dir = newOutDir();
		const build = stubBuild();
		const result = await bake(stubRequest(dir), { build, readMedia });
		expect(result).toEqual({
			ok: false,
			errors: [{ rule: 'media-hash-mismatch', message: expect.stringContaining(VIDEO) }]
		});
		// 매체는 빌드보다 먼저 본다
		expect(build.calls).toBe(0);
		expect(await exists(dir)).toBe(false);
	});

	it('ReadMedia 가 null 을 주면 media-missing 이다', async () => {
		const real = readFixtureMedia(content.root);
		const readMedia: ReadMedia = async (hash) => (hash === IMAGE ? null : real(hash));
		const dir = newOutDir();
		const result = await bake(stubRequest(dir), { build: stubBuild(), readMedia });
		expect(result).toEqual({ ok: false, errors: [{ rule: 'media-missing', message: expect.stringContaining(IMAGE) }] });
		expect(await exists(dir)).toBe(false);
	});

	it('data 에 </script><!-- 가 들어도 ph-data 를 JSON.parse 한 값이 원래와 같다', async () => {
		const data = {
			scene: 'sample-card',
			note: '</script><!-- </SCRIPT> <!--',
			nested: ['<', { '</script>': '<!--' }, 1.5, null, true]
		};
		const dir = newOutDir();
		const result = await bake(stubRequest(dir, { data }), { build: stubBuild(), readMedia: readFixtureMedia(content.root) });
		const html = await readHtml(dir, result);
		expect(readPhData(html).data).toEqual(data);
		expect(codeScripts(html).map((e) => e.text)).toEqual(['globalThis.baked = 1;']);
	});

	it('구운 뒤 소스 폴더와 내용 폴더에 새 파일이 없다', async () => {
		const outside = (rel: string): boolean => rel.split('/').includes('node_modules');
		const snapshot = async () => ({
			hub: (await readdir(HUB)).sort(),
			src: await listFiles(join(HUB, 'src')),
			fixtures: await listFiles(join(HUB, 'tests/fixtures')),
			content: await listFiles(content.root, outside)
		});
		const before = await snapshot();
		const { result } = await realBake({ mode: 'folder', inlineVideo: 'blob' });
		expect(result.ok).toBe(true);
		expect(await snapshot()).toEqual(before);
	});

	it('굽기가 받은 장면 목록이 같은 내용 폴더로 빌드한 세대 manifest 의 장면 목록과 같다', async () => {
		const seen: string[][] = [];
		const spy: ListScenes = async (roots) => {
			const listed = await scanScenes(roots);
			if (listed.ok) seen.push(listed.list.scenes.map((s) => s.id).sort());
			return listed;
		};
		const { result } = await realBake({ mode: 'inline', inlineVideo: 'data' }, spy);
		expect(result.ok).toBe(true);
		const generation = await buildGeneration(settings(), scanScenes, HUB_THEME_CONTRACT, quietLog);
		if (!generation.ok) throw new Error(`세대 빌드가 실패했다: ${JSON.stringify(generation.errors)}`);
		const ids = Object.keys(generation.manifest.scenes).sort();
		expect(ids.length).toBeGreaterThan(1);
		expect(seen).toEqual([ids]);
	});

	it('구운 HTML 의 실행 코드는 <script type="module"> 하나에 있다', async () => {
		const { dir, result } = await realBake({ mode: 'inline', inlineVideo: 'data' });
		const html = await readHtml(dir, result);
		const elements = readElements(html);
		const scripts = elements.filter((e) => e.name === 'script');
		expect(scripts.map((e) => (isJsonScript(e) ? 'json' : e.attrs.trim()))).toEqual(['json', 'type="module"']);
		// 요소의 속성에 처리기(onload 등)가 없다
		expect(elements.filter((e) => /\son[a-z]+\s*=/i.test(e.attrs))).toEqual([]);
	});

	it('sceneIds 에 없는 장면의 코드는 구운 HTML 에 없다', async () => {
		// 장면 id 는 셸에 넘기는 표의 열쇠와 장면 정의(scene.ts)의 id 로 두 번 나온다
		const times = (code: string, id: string): number => [...code.matchAll(new RegExp(`(["'\`])${id}\\1`, 'g'))].length;
		const only = await realBake({ mode: 'inline', inlineVideo: 'data', scene: 'sample-card' });
		const code = codeScripts(await readHtml(only.dir, only.result))[0]?.text ?? '';
		expect(times(code, 'sample-card')).toBeGreaterThanOrEqual(2);
		for (const id of ['lerp-card', 'media-card', 'probe-media', 'raw-canvas']) expect(code).not.toContain(id);

		// 같은 셸로 lerp-card 를 더해 구우면 그 장면의 정의가 든다. 위의 확인이 장면 코드를 볼 수 있다는 뜻이다
		const both = await realBake({ mode: 'inline', inlineVideo: 'data', sceneIds: ['sample-card', 'lerp-card'] });
		const bothCode = codeScripts(await readHtml(both.dir, both.result))[0]?.text ?? '';
		expect(times(bothCode, 'lerp-card')).toBeGreaterThanOrEqual(2);
		for (const id of ['media-card', 'probe-media', 'raw-canvas']) expect(bothCode).not.toContain(id);
	});

	it('출력 폴더가 비어 있지 않으면 out-dir-not-empty 로 실패하고 있던 파일을 그대로 둔다', async () => {
		const dir = newOutDir();
		await mkdir(dir);
		await writeFile(join(dir, 'keep.txt'), 'keep');
		const build = stubBuild();
		const result = await bake(stubRequest(dir), { build, readMedia: readFixtureMedia(content.root) });
		expect(result).toEqual({ ok: false, errors: [{ rule: 'out-dir-not-empty', message: expect.any(String) }] });
		expect(build.calls).toBe(0);
		expect(await listFiles(dir)).toEqual(['keep.txt']);
	});

	it('요청의 칸이나 매체의 형식이 틀리면 request-invalid·media-type-invalid 로 실패한다', async () => {
		const dir = newOutDir();
		const wrong: BakeRequestJson = JSON.parse(
			JSON.stringify({ ...stubRequest(dir), mode: 'zip', outDir: 'relative/out', media: [{ ref: 'media:xyz', pixels: 1 }] })
		);
		const invalid = await bake(wrong, { build: stubBuild(), readMedia: readFixtureMedia(content.root) });
		expect(invalid).toEqual({
			ok: false,
			errors: [{ rule: 'request-invalid', message: expect.stringMatching(/mode.*media\[0\]\.ref.*media\[0\]\.pixels.*outDir/) }]
		});

		const real = readFixtureMedia(content.root);
		const readMedia: ReadMedia = async (hash) => {
			const found = await real(hash);
			return found === null ? null : { ...found, type: 'video/mp4;base64,x' };
		};
		const result = await bake(stubRequest(dir), { build: stubBuild(), readMedia });
		expect(result).toEqual({
			ok: false,
			errors: [
				{ rule: 'media-type-invalid', message: expect.stringContaining(VIDEO) },
				{ rule: 'media-type-invalid', message: expect.stringContaining(IMAGE) }
			]
		});
		expect(await exists(dir)).toBe(false);
	});
});
