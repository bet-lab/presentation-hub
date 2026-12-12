import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
import { buildPort, probeRequest, type ProbeOptions } from '../helpers/bake-probe.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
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
function stubBuild(over: { leftovers?: string[] } = {}): BuildSingleFile & { calls: number } {
	const port = Object.assign(
		async () => {
			port.calls += 1;
			return { ok: true as const, js: 'globalThis.baked = 1;', css: 'p { color: red; }', leftovers: over.leftovers ?? [] };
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
		// 매체는 모두 HTML 안에 든다. blob 으로 넣으면 바이트와 형식만 적는다
		const media = readPhData(html).media;
		expect(Object.keys(media).sort()).toEqual([VIDEO, IMAGE].sort());
		expect(media[VIDEO]).toEqual({ type: 'video/mp4', base64: expect.any(String) });
		expect(html).not.toContain('blob:');
		// 기기의 경로가 구운 파일에 실리지 않는다
		for (const path of [HUB, content.root, cache.dir, outs.dir]) expect(html).not.toContain(path);
	});

	it('folder: index.html 과 media/<sha256>.mp4 가 있고 pixels 그림은 HTML 안에 있다', async () => {
		const { dir, result } = await realBake({ mode: 'folder', inlineVideo: 'data' });
		const side = `media/${VIDEO}.mp4`;
		expect(result).toEqual({ ok: true, html: 'index.html', files: ['index.html', side] });
		expect(await listFiles(dir)).toEqual(['index.html', side]);
		expect(sha256(await readFile(join(dir, side)))).toBe(VIDEO);
		const media = readPhData(await readHtml(dir, result)).media;
		const png = await readFile(join(content.root, 'media/objects', IMAGE.slice(0, 2), IMAGE));
		expect(media).toEqual({
			[VIDEO]: { url: side },
			[IMAGE]: { url: `data:image/png;base64,${png.toString('base64')}` }
		});
	});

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
		const generation = await buildGeneration(settings(), scanScenes, quietLog);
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
		for (const id of ['lerp-card', 'media-card', 'raw-canvas']) expect(code).not.toContain(id);

		// 같은 셸로 lerp-card 를 더해 구우면 그 장면의 정의가 든다. 위의 확인이 장면 코드를 볼 수 있다는 뜻이다
		const both = await realBake({ mode: 'inline', inlineVideo: 'data', sceneIds: ['sample-card', 'lerp-card'] });
		const bothCode = codeScripts(await readHtml(both.dir, both.result))[0]?.text ?? '';
		expect(times(bothCode, 'lerp-card')).toBeGreaterThanOrEqual(2);
		for (const id of ['media-card', 'raw-canvas']) expect(bothCode).not.toContain(id);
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
