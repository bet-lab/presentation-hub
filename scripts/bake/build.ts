import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build, type Plugin } from 'vite';
import type { BakedMediaTable } from '../../src/lib/engine/baked-media.ts';
import type { MediaRef } from '../../src/lib/scene-kit/types.ts';
import { parseManifest, type MediaRecord } from '../../src/lib/server/media/manifest.ts';
import { sceneRoots, type ContentPaths } from '../../vite/content.ts';
import { collectScenes, type SceneFolder } from '../../vite/scenes/collect.ts';
import { scenesPlugin } from '../../vite/scenes/plugin.ts';
import { isFile, isInside, realFile, realPath } from '../../vite/scenes/real-path.ts';
import { svelteCompilerOptions } from '../../vite/svelte-options.ts';
import { assembleHtml, takeBuildOutput } from './assemble.ts';
import { BakeMediaError, planMedia, type BakeMode, type MediaPlanEntry } from './media-plan.ts';
import { DEFAULT_VIDEO_AS, type VideoAs } from './video-as.ts';

export { BakeInlineError } from './assemble.ts';

export type BakeOptions = {
	hubRoot: string;
	content: ContentPaths;
	// 진입 모듈의 경로(상대 경로면 hubRoot 기준). 1단계는 탐침 셸, 4단계부터 발표 앱
	shell: string;
	// 넣을 장면. collectScenes(sceneRoots(…)) 의 결과에서만 찾는다
	sceneIds: string[];
	// 셸에 넘기는 JSON(ph-data). 객체에 문자열 title 이 있으면 문서의 <title> 로도 쓴다
	data: unknown;
	mediaRefs: { ref: MediaRef; pixels: boolean }[];
	mode: BakeMode;
	// inline 일 때 영상의 주소 꼴. 없으면 DEFAULT_VIDEO_AS(./video-as.ts)
	videoAs?: VideoAs;
	// 허브와 내용 폴더 밖이어야 하고, 없거나 비어 있어야 한다
	outDir: string;
};

// dir 은 출력 폴더, index 는 index.html, mediaFiles 는 media/ 에 복사한 파일의 경로, bytes 는 쓴 바이트의 합이다.
export type BakeOutput = { dir: string; index: string; mediaFiles: string[]; bytes: number };

export class BakeOutDirError extends Error {
	override name = 'BakeOutDirError';
}

export class UnknownSceneError extends Error {
	override name = 'UnknownSceneError';
}

const SCENES_ID = 'virtual:bake-scenes';
const MAIN_ID = 'virtual:bake-main';

// 굽기는 한 번에 하나만 돈다(10.1절). 빌드하는 동안 process.env.NODE_ENV 를 바꾸므로 한 프로세스 안에서도 겹치지 않게 줄을 세운다.
let queue: Promise<unknown> = Promise.resolve();

// 덱 하나를 발표용 정적 파일로 굽는다. 매체를 먼저 정해 확인한 뒤 빌드하고, HTML 에 넣을 값은 마지막에 한 번만 직렬화한다.
export function bake(o: BakeOptions): Promise<BakeOutput> {
	const run = queue.then(() => bakeNow(o));
	// 앞 굽기가 실패해도 다음 굽기는 돈다.
	queue = run.catch(() => undefined);
	return run;
}

async function bakeNow(o: BakeOptions): Promise<BakeOutput> {
	// 1. 출력 폴더
	const outDir = resolve(o.outDir);
	const protectedRoots = [o.hubRoot, o.content.root];
	await checkOutDir(outDir, protectedRoots);

	// 2. 매체를 넣을 자리를 정하고 파일이 있는지 본다. 빌드보다 먼저 한다.
	const plan = planMedia({
		refs: o.mediaRefs,
		manifest: await readManifest(o.content.media),
		mediaDir: o.content.media,
		mode: o.mode
	});
	const missingFiles = plan.filter((p) => !isFile(p.file)).map((p) => p.file);
	if (missingFiles.length) throw new BakeMediaError({ missingFiles });
	// 읽고 복사하는 것은 확인한 실제 경로의 파일이다. HTML 에 넣을 매체는 여기서 읽어 해시를 잰 바이트를 그대로 넣는다.
	const source = await checkMediaFiles(plan, o.content.media);

	// 3–4. 빌드하고 결과를 검사한다.
	const scenes = pickScenes(o);
	const { js, css } = takeBuildOutput(await buildBundle(o, scenes));

	// 5–6. 매체 표를 만들고 HTML 을 조립한다.
	const table: BakedMediaTable = {};
	const copies: Copy[] = [];
	for (const p of plan) {
		const checked = source.get(p.file)!;
		if (p.place === 'embed') {
			table[p.sha256] = { type: p.type, b64: checked.bytes!.toString('base64') };
		} else {
			// <sha256>.<확장자>. 매체 목록이 정한 파일의 이름과 같다.
			const name = basename(p.file);
			copies.push({ from: checked.real, name, file: p.file, sha256: p.sha256 });
			table[p.sha256] = { type: p.type, url: `media/${name}` };
		}
	}
	const html = assembleHtml({
		title: titleOf(o.data),
		css,
		js,
		data: o.data,
		media: { videoAs: o.videoAs ?? DEFAULT_VIDEO_AS, table }
	});

	// 7. 쓰고, 출력 폴더에 index.html 과 media/ 밖에 아무것도 없는지 다시 본다. 빌드하는 사이에 출력 폴더의 경로가
	//    링크로 바뀌었을 수 있으므로 쓰기 바로 앞에서 자리를 한 번 더 본다.
	assertOutside(outDir, protectedRoots);
	return writeOutput(outDir, html, copies);
}

// 출력 폴더는 허브 뿌리와 내용 뿌리 밖이어야 하고(소스 폴더에는 아무것도 쓰지 않는다), 없거나 비어 있어야 한다.
// 비어 있지 않은 폴더는 지우지 않고 거절한다.
async function checkOutDir(outDir: string, roots: string[]): Promise<void> {
	assertOutside(outDir, roots);
	let entries: string[];
	try {
		entries = await readdir(outDir);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
		throw new BakeOutDirError(`굽기의 출력 폴더를 읽지 못했다: ${outDir}`, { cause: e });
	}
	if (entries.length) throw new BakeOutDirError(`굽기의 출력 폴더가 비어 있지 않다: ${outDir}`);
}

// 실제 경로로 본다. 경로의 ? 와 # 는 이름의 글자다(Vite 의 질의를 떼는 realFile 을 쓰면 '링크?q' 가 '링크' 로 끊긴다).
// 아직 없는 경로는 있는 가장 가까운 조상의 실제 경로로 본다.
function assertOutside(outDir: string, roots: string[]): void {
	const real = realPath(outDir);
	for (const root of roots.map(realPath))
		if (real === root || isInside(root, real))
			throw new BakeOutDirError(`굽기의 출력 폴더는 허브와 내용 폴더 밖이어야 한다: ${outDir}`);
}

// 복사할 매체 하나. file 과 sha256 은 매체 목록의 경로와 해시다(복사한 것을 다시 재어 견준다).
type Copy = { from: string; name: string; file: string; sha256: string };
// 확인한 매체 하나. real 은 실제 경로, bytes 는 HTML 에 넣을 매체를 읽어 해시를 잰 바이트다.
type CheckedMedia = { real: string; bytes?: Buffer };

// 매체 파일마다 실제 경로가 내용의 매체 폴더 안이고 바이트의 sha256 이 매체 목록의 해시와 같은지 본다. 해시 이름의
// 파일이 매체 폴더 밖의 파일로 가는 링크이면 그 파일이 구운 파일에 들어간다. 무엇이든 쓰기 전에 본다.
// 확인한 뒤 빌드하는 사이에 파일이 바뀔 수 있다. 그래서 HTML 에 넣을 매체는 한 번 읽은 바이트를 재고 그 바이트를
// 넣는다. 복사할 매체는 여기서 미리 재고(빌드 전에 멈추려고), 복사한 것을 writeOutput 이 다시 잰다.
async function checkMediaFiles(plan: MediaPlanEntry[], mediaDir: string): Promise<Map<string, CheckedMedia>> {
	const store = realPath(mediaDir);
	const source = new Map<string, CheckedMedia>();
	const outsideStore: string[] = [];
	const hashMismatch: string[] = [];
	for (const p of plan) {
		const real = realPath(p.file);
		if (!isInside(store, real)) {
			outsideStore.push(p.file);
			continue;
		}
		const bytes = p.place === 'embed' ? await readFile(real) : undefined;
		const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : await sha256Of(real);
		if (hash !== p.sha256) hashMismatch.push(p.file);
		else source.set(p.file, { real, bytes });
	}
	if (outsideStore.length || hashMismatch.length) throw new BakeMediaError({ outsideStore, hashMismatch });
	return source;
}

async function sha256Of(file: string): Promise<string> {
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
	return hash.digest('hex');
}

// 매체 목록이 없으면 빈 목록으로 본다(가리키는 매체가 있으면 planMedia 가 목록에 없다고 알린다).
async function readManifest(mediaDir: string): Promise<MediaRecord[]> {
	let text: string;
	try {
		text = await readFile(join(mediaDir, 'manifest.jsonl'), 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw e;
	}
	return parseManifest(text);
}

// 개발 서버와 같은 탐색 결과에서 sceneIds 의 장면을 그 차례로 고른다.
function pickScenes(o: BakeOptions): SceneFolder[] {
	const { scenes } = collectScenes(sceneRoots(o.hubRoot, o.content));
	const byId = new Map(scenes.map((s) => [s.id, s]));
	const ids = [...new Set(o.sceneIds)];
	const unknown = ids.filter((id) => !byId.has(id));
	if (unknown.length) throw new UnknownSceneError(`장면 목록에 없는 장면이다: ${unknown.join(', ')}`);
	return ids.map((id) => byId.get(id)!);
}

// SvelteKit 을 거치지 않는 전용 빌드. 결과는 디스크에 쓰지 않고 받는다. 뿌리는 리포 밖 임시 폴더다.
// Svelte 는 배포용으로 컴파일한다. Vite 는 process.env.NODE_ENV 로만 배포용인지 정하고, 시험 도구(test)나
// 개발 서버(development)가 이미 값을 두었으면 바꾸지 않는다. 개발용 컴파일은 장면 파일의 이름과 경로를 코드에 넣는다.
async function buildBundle(o: BakeOptions, scenes: SceneFolder[]): Promise<unknown> {
	const work = await mkdtemp(join(tmpdir(), 'ph-bake-'));
	const previous = process.env.NODE_ENV;
	process.env.NODE_ENV = 'production';
	try {
		return await build({
			configFile: false,
			root: work,
			mode: 'production',
			logLevel: 'warn',
			publicDir: false,
			envDir: false,
			plugins: [
				// 컴파일 옵션은 vite.config.ts 의 sveltekit() 와 같은 것을 쓴다.
				svelte({ configFile: false, compilerOptions: svelteCompilerOptions() }),
				// 장면의 import 규칙. worker 굽기에는 이 플러그인이 스스로 들어간다.
				scenesPlugin({ roots: sceneRoots(o.hubRoot, o.content), hubRoot: o.hubRoot }),
				bakeEntries(scenes, resolve(o.hubRoot, o.shell))
			],
			build: {
				write: false,
				cssCodeSplit: false,
				rolldownOptions: { input: MAIN_ID, output: { codeSplitting: false } }
			}
		});
	} finally {
		if (previous === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = previous;
		await rm(work, { recursive: true, force: true });
	}
}

// virtual:bake-main 은 셸을 부르고, virtual:bake-scenes 는 고른 장면만 정적으로 부른다.
function bakeEntries(scenes: SceneFolder[], shell: string): Plugin {
	const resolvedScenes = `\0${SCENES_ID}`;
	const resolvedMain = `\0${MAIN_ID}`;
	return {
		name: 'presentation-hub:bake',
		enforce: 'pre',

		async resolveId(id, importer, options) {
			if (id === SCENES_ID) return resolvedScenes;
			if (id === MAIN_ID) return resolvedMain;
			if (importer !== resolvedScenes) return null;
			// 장면 파일은 훑은 뒤 링크로 바뀌었을 수 있다. 풀린 실제 경로가 그 장면의 폴더 안이어야 한다.
			const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
			if (!resolved) return null;
			const real = realFile(resolved.id);
			if (resolved.external || !scenes.some((s) => isInside(s.dir, real)))
				throw new Error(`장면 import 거절: ${SCENES_ID}: ${id} — 장면 폴더 밖의 파일이다: ${real}`);
			return resolved;
		},

		load(id) {
			if (id === resolvedMain) return `import ${JSON.stringify(shell)};\n`;
			if (id === resolvedScenes) return bakeScenesModule(scenes);
		}
	};
}

// 장면 폴더의 경로(dir)는 싣지 않는다. 함수들은 이미 불러온 모듈을 바로 돌려준다.
function bakeScenesModule(scenes: SceneFolder[]): string {
	const q = (s: string) => JSON.stringify(s);
	const imports: string[] = [];
	const rows = scenes.map((s, i) => {
		imports.push(`import def${i} from ${q(s.def)};`, `import component${i} from ${q(s.component)};`);
		if (s.preview) imports.push(`import preview${i} from ${q(s.preview)};`);
		const preview = s.preview ? `preview${i}` : 'null';
		return (
			`\t{ id: ${q(s.id)}, origin: ${q(s.origin)}, def: () => Promise.resolve(def${i}), ` +
			`component: () => Promise.resolve(component${i}), preview: () => Promise.resolve(${preview}) }`
		);
	});
	return `${imports.join('\n')}\nexport const scenes = [\n${rows.join(',\n')}\n];\n`;
}

function titleOf(data: unknown): string {
	const title = typeof data === 'object' && data !== null ? (data as { title?: unknown }).title : undefined;
	return typeof title === 'string' ? title : '';
}

async function writeOutput(outDir: string, html: string, copies: Copy[]): Promise<BakeOutput> {
	const index = join(outDir, 'index.html');
	const mediaDir = join(outDir, 'media');
	const mediaFiles = copies.map((c) => join(mediaDir, c.name));
	// 실패하면 이 굽기가 만든 것만 지운다. 하나를 만들 때마다 표시하고, 표시한 것만 만든 반대 순서로 지운다.
	// 검사한 뒤 그사이 다른 것이 같은 이름을 만들었으면(EEXIST) 그것은 남의 것이라 건드리지 않는다.
	// 복사한 매체의 해시, 마지막 목록 검사와 바이트 세기도 이 범위 안에서 한다. 검사가 실패해도 이 굽기가 쓴 것은 지워
	// 다시 구울 수 있게 한다.
	const madeDirs: string[] = [];
	const madeFiles: string[] = [];
	// 쓰다 만 파일을 이 굽기의 것으로 보는 것은 쓰기가 이미 있는 이름을 덮지 않을 때만 맞다. 그래서 복사는
	// COPYFILE_EXCL, 쓰기는 'wx' 로 한다. 이 둘이 없으면 EEXIST 가 오지 않고 남의 파일을 덮은 뒤 지우게 된다.
	const writeNew = async (file: string, write: () => Promise<void>) => {
		try {
			await write();
		} catch (e) {
			// 열고 나서 실패했으면 쓰다 만 파일이 남는다. 그 파일도 이 굽기의 것이다.
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') madeFiles.push(file);
			throw e;
		}
		madeFiles.push(file);
	};
	try {
		// 처음 만든 폴더를 돌려준다. 그 아래로 outDir 까지가 이 굽기가 만든 폴더다.
		const first = await mkdir(outDir, { recursive: true });
		if (first !== undefined)
			for (let d = outDir; ; d = dirname(d)) {
				madeDirs.push(d);
				if (d === first || d === dirname(d)) break;
			}
		if (copies.length) {
			await mkdir(mediaDir);
			madeDirs.unshift(mediaDir);
		}
		for (const [i, c] of copies.entries()) {
			await writeNew(mediaFiles[i]!, () => copyFile(c.from, mediaFiles[i]!, constants.COPYFILE_EXCL));
			// 내놓는 것은 복사한 바이트다. 확인한 뒤 원본이 바뀌었으면 매체 목록의 해시와 다르다.
			if ((await sha256Of(mediaFiles[i]!)) !== c.sha256) throw new BakeMediaError({ hashMismatch: [c.file] });
		}
		await writeNew(index, () => writeFile(index, html, { flag: 'wx' }));

		const names = (await readdir(outDir)).toSorted();
		const expected = copies.length ? ['index.html', 'media'] : ['index.html'];
		const media = copies.length ? (await readdir(mediaDir)).toSorted() : [];
		const expectedMedia = copies.map((c) => c.name).toSorted();
		if (names.join('\0') !== expected.join('\0') || media.join('\0') !== expectedMedia.join('\0'))
			throw new BakeOutDirError(`굽기의 출력 폴더에 index.html 과 media/ 밖의 것이 있다: ${outDir}`);

		let bytes = Buffer.byteLength(html);
		for (const f of mediaFiles) bytes += (await stat(f)).size;
		return { dir: outDir, index, mediaFiles, bytes };
	} catch (e) {
		for (const f of madeFiles.toReversed()) await rm(f, { force: true });
		// 폴더는 비어 있을 때만 지운다(rmdir). 그사이 남이 넣은 것이 있으면 폴더째 남는다.
		for (const d of madeDirs) await rmdir(d).catch(() => undefined);
		throw e;
	}
}
