import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { InlineConfig, Logger, Plugin, Rolldown } from 'vite';
import {
	Built,
	BuildRejected,
	CatalogInvalid,
	CompileFailed,
	DuplicateThemeId,
	Generation,
	type Rejection
} from './build.model.ts';
import { checkContentPackage, declaredPackages, ensureInstalled } from './content-package.server.ts';
import {
	Detail,
	FsPath,
	GenerationId,
	InvalidGenerationId,
	InvalidPath,
	Manifest,
	ThemeName,
	type ManifestJson
} from './generation.values.ts';
import {
	readManifestJson,
	rejectionsJson,
	toBuildJson,
	type BuildErrorJson,
	type BuildJson,
	type BuildRequestJson
} from './generation.wire.ts';
import type { ListScenes, SceneListJson } from './ports.ts';
import { pathScopeOf } from './path-scope.server.ts';
import { sceneEntryId, sceneGuard, sceneIdOfFacade, SINGLE_ENTRY, type SceneRootJson } from './resolve-plugin.server.ts';
import { checkSceneIds, findForbiddenApis, generationId, readTrackedFiles } from './scene-source.server.ts';

// 플레이어와 모든 장면·테마를 프로덕션 조건으로 묶어 세대를 만든다(설계 5.2절).
// vite 와 Svelte 플러그인은 빌드 함수 안에서 불러온다. 서버가 쓰는 builder-process.server.ts 와 같은 공개 면에서 나가므로,
// 맨 위에서 불러오면 서버 프로세스에 vite 가 실린다.

type SceneJson = SceneListJson['scenes'][number];

/** 설치와 Vite 의 기록을 받는 곳. 빌더 프로세스에서는 표준 오류이고, 시험은 제 버퍼를 준다 */
export type BuildLog = (text: string) => void;

const stderrLog: BuildLog = (text) => {
	process.stderr.write(text);
};
type ThemeFile = { id: string; file: string };

/** 빌드 전 검사를 모두 통과한 소스 */
type Prepared = {
	hubRoot: string;
	contentRoot: string;
	scenes: SceneJson[];
	previews: Map<string, unknown>;
	themes: ThemeFile[];
	roots: SceneRootJson[];
};

const PLAYER_DIR = join('src', 'apps', 'player');
const PLAYER_HTML = 'player.html';
const PLAYER_INPUT = '_player';
const THEME_FILE = 'theme.css';
// 장면 id 와 같은 꼴. 테마 폴더 이름이 곧 테마 id 다
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

const errorText = (error: unknown): string =>
	stripVTControlCharacters(error instanceof Error ? error.message : String(error));

const realOrSame = async (path: string): Promise<string> => {
	try {
		return await realpath(path);
	} catch {
		return path;
	}
};

const exists = async (path: string): Promise<boolean> => {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
};

// ---------- 빌드 전 검사 ----------

// 테마 뿌리 아래의 <테마 id>/theme.css. 없는 뿌리는 빈 것이다
const listThemes = async (root: string): Promise<ThemeFile[]> => {
	let names: string[];
	try {
		names = await readdir(root);
	} catch {
		return [];
	}
	const themes: ThemeFile[] = [];
	for (const name of names.toSorted()) {
		if (!THEME_ID.test(name)) continue;
		const file = join(root, name, THEME_FILE);
		if (await exists(file)) themes.push({ id: name, file });
	}
	return themes;
};

const readPreview = async (path: string): Promise<{ value: unknown } | { error: string }> => {
	try {
		return { value: JSON.parse(await readFile(path, 'utf8')) };
	} catch (error) {
		return { error: errorText(error) };
	}
};

/**
 * 차례: 내용 package.json 검사 → 설치(표식이 낡았으면) → 장면 목록 → 테마 → 장면 파일의 AST 검사.
 * 거절은 단계 안에서 모두 모은다. 앞 단계가 거절되면 뒤 단계는 돌리지 않는다(설치 없이 목록을 만들어도 뜻이 없다).
 */
async function prepare(req: BuildRequestJson, listScenes: ListScenes, log: BuildLog): Promise<Prepared | BuildRejected> {
	const hubRoot = await realOrSame(req.hubRoot);
	const contentRoot = await realOrSame(req.contentRoot);

	const declared = await checkContentPackage(contentRoot);
	if (declared.length > 0) return new BuildRejected(declared);
	const installed = await ensureInstalled(contentRoot, log);
	if (installed !== null) return new BuildRejected([installed]);

	const hubScenes = join(hubRoot, 'src', 'scenes');
	const contentScenes = join(contentRoot, 'scenes');
	const listed = await listScenes({ hubScenes, contentScenes });
	if (!listed.ok) return new BuildRejected(listed.errors.map((e) => new CatalogInvalid(Detail.of(e))));
	const scenes = listed.list.scenes;

	const rejections: Rejection[] = [];
	const hubThemes = await listThemes(join(hubRoot, 'src', 'themes'));
	const contentThemes = await listThemes(join(contentRoot, 'themes'));
	for (const theme of contentThemes) {
		if (hubThemes.some((h) => h.id === theme.id)) rejections.push(new DuplicateThemeId(ThemeName.of(theme.id)));
	}

	const sceneRoots = [await realOrSame(hubScenes), await realOrSame(contentScenes)];
	const forbidden = await findForbiddenApis(sceneRoots);
	rejections.push(...forbidden.rejections);
	for (const text of forbidden.unreadable) {
		rejections.push(new CompileFailed(Detail.of(`Svelte 파일을 읽지 못했다: ${text}`)));
	}
	rejections.push(...(await checkSceneIds(scenes)));

	const previews = new Map<string, unknown>();
	for (const scene of scenes) {
		if (scene.preview === null) {
			previews.set(scene.id, null);
			continue;
		}
		const read = await readPreview(scene.preview);
		if ('error' in read) {
			rejections.push(new CompileFailed(Detail.of(`${scene.id} 의 preview.json 을 읽지 못했다: ${read.error}`)));
		} else {
			previews.set(scene.id, read.value);
		}
	}
	if (rejections.length > 0) return new BuildRejected(rejections);

	const [hubSceneRoot = hubScenes, contentSceneRoot = contentScenes] = sceneRoots;
	return {
		hubRoot,
		contentRoot,
		scenes,
		previews,
		themes: [...hubThemes, ...contentThemes],
		// 맨 이름이 풀려 닿아도 되는 설치 폴더. 링크를 푼 실제 경로로 견준다
		roots: [
			{
				sceneRoot: hubSceneRoot,
				packageDir: hubRoot,
				install: await realOrSame(join(hubRoot, 'node_modules')),
				declared: await declaredPackages(hubRoot)
			},
			{
				sceneRoot: contentSceneRoot,
				packageDir: contentRoot,
				install: await realOrSame(join(contentRoot, 'node_modules')),
				declared: await declaredPackages(contentRoot)
			}
		]
	};
}

// ---------- 허브 판 ----------

const run = (command: string, args: string[]): Promise<string | null> =>
	new Promise((resolve) => {
		execFile(command, args, { encoding: 'utf8' }, (error, stdout) => resolve(error === null ? stdout : null));
	});

/** 허브 체크아웃의 커밋. 허브 폴더가 제 git 체크아웃이 아니면 package.json 의 판이다. */
async function hubVersion(hubRoot: string): Promise<string> {
	const out = await run('git', ['-C', hubRoot, 'rev-parse', '--show-toplevel', 'HEAD']);
	const [top, commit] = (out ?? '').trim().split('\n');
	if (top !== undefined && commit !== undefined && (await realOrSame(top)) === hubRoot) return `git ${commit}`;
	try {
		const pkg: unknown = JSON.parse(await readFile(join(hubRoot, 'package.json'), 'utf8'));
		const version = typeof pkg === 'object' && pkg !== null && 'version' in pkg ? String(pkg.version) : '';
		return `package ${version}`;
	} catch {
		return 'unknown';
	}
}

// ---------- Vite ----------

// Vite 의 기록은 기록처(빌더 프로세스에서는 표준 오류)로 보낸다. 빌더의 표준 출력에는 답 한 줄만 쓴다.
// 진행 기록(info)은 싣지 않는다. 실패의 까닭은 답의 errors 에 실린다.
const viteLogger = (log: BuildLog): Logger => {
	const warned = new Set<string>();
	const write = (msg: string): void => {
		log(`${msg}\n`);
	};
	const logger: Logger = {
		hasWarned: false,
		info: () => {},
		warn(msg) {
			logger.hasWarned = true;
			write(msg);
		},
		warnOnce(msg) {
			if (warned.has(msg)) return;
			warned.add(msg);
			logger.warn(msg);
		},
		error: write,
		clearScreen: () => {},
		hasErrorLogged: () => false
	};
	return logger;
};

type ViteContext = {
	prepared: Prepared;
	cacheDir: string;
	log: BuildLog;
	single?: { entry: string; sceneIds: string[] };
};

/**
 * 세대 빌드와 굽기가 함께 쓰는 설정. 허브의 Vite 설정을 읽지 않는다(configFile: false).
 * root 는 플레이어 HTML 의 폴더이고, base './' 로 플레이어 HTML 과 CSS 가 세대 폴더 기준으로 자산을 찾는다.
 */
async function viteConfig(ctx: ViteContext, rejected: Rejection[]): Promise<InlineConfig> {
	const { svelte } = await import('@sveltejs/vite-plugin-svelte');
	const { hubRoot, scenes, roots } = ctx.prepared;
	const guard = sceneGuard({
		hub: {
			root: hubRoot,
			src: join(hubRoot, 'src'),
			install: await realOrSame(join(hubRoot, 'node_modules')),
			sceneKit: await realOrSame(join(hubRoot, 'node_modules', '@presentation-hub', 'scene-kit'))
		},
		roots,
		scenes: scenes.map((s) => ({ id: s.id, dir: s.dir, entry: s.entry })),
		single: ctx.single,
		rejected
	});
	return {
		configFile: false,
		envDir: false,
		// 링크를 푼 자리. 출력 청크의 facadeModuleId 와 견주는 플레이어 HTML 의 경로도 실제 경로다
		root: await realOrSame(join(hubRoot, PLAYER_DIR)),
		base: './',
		publicDir: false,
		// 허브의 node_modules/.vite 를 쓰지 않는다
		cacheDir: join(ctx.cacheDir, 'vite'),
		mode: 'production',
		logLevel: 'warn',
		customLogger: viteLogger(ctx.log),
		clearScreen: false,
		// 허브나 내용 폴더의 PostCSS 설정 파일은 읽지 않는다. CSS 가 읽는 파일을 판정하는 플러그인 하나만 건다
		css: { postcss: { plugins: [guard.postcss] } },
		// 패키지의 new Worker 등으로 별도 빌드에 도달해도 장면 판정 없이 워커를 묶지 않는다.
		worker: {
			plugins() {
				const message = '워커는 별도 빌드로 묶여 쓸 수 없다. 자산은 import로 불러오고 매체는 configureMedia로 받는다.';
				rejected.push(new CompileFailed(Detail.of(message)));
				throw new Error(message);
			}
		},
		// Vite 가 크기 한도를 묻는 자산은 판정을 거쳐야 데이터 주소로 묶는다.
		build: { assetsInlineLimit: guard.inlineLimit },
		plugins: [
			guard.vite,
			svelte({
				configFile: false,
				// 라이브러리(node_modules) 밖의 파일은 runes 모드로 컴파일한다
				dynamicCompileOptions: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : { runes: true }
			}),
			guard.urls,
			guard.output
		]
	};
}

// 장면 청크와 그 청크가 정적으로 부르는 청크의 CSS
const cssOf = (bundle: Rolldown.OutputBundle, fileName: string, seen = new Set<string>()): string[] => {
	if (seen.has(fileName)) return [];
	seen.add(fileName);
	const chunk = bundle[fileName];
	if (chunk === undefined || chunk.type !== 'chunk') return [];
	const own = [...(chunk.viteMetadata?.importedCss ?? [])];
	return [...new Set([...chunk.imports.flatMap((next) => cssOf(bundle, next, seen)), ...own])];
};

type Collected = { player: ManifestJson['player'] | null; scenes: Map<string, { js: string; css: string[] }> };

// 출력 묶음에서 플레이어와 장면마다의 파일 이름을 모은다
const collectPlugin = (playerHtml: string, into: Collected): Plugin => ({
	name: 'presentation-hub:collect-generation',
	generateBundle(_options, bundle) {
		for (const item of Object.values(bundle)) {
			if (item.type !== 'chunk' || !item.isEntry) continue;
			const sceneId = sceneIdOfFacade(item.facadeModuleId);
			if (sceneId !== null) into.scenes.set(sceneId, { js: item.fileName, css: cssOf(bundle, item.fileName) });
			else if (item.facadeModuleId === playerHtml) {
				into.player = { html: PLAYER_HTML, js: item.fileName, css: cssOf(bundle, item.fileName) };
			}
		}
	}
});

const hashName = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 8);

/** 세대 폴더들이 놓이는 곳. 세대 파일을 내주는 serve.server.ts 도 같은 자리를 본다 */
export const generationsDir = (cacheDir: string): string => join(cacheDir, 'generations');

const readManifest = async (dir: string): Promise<ManifestJson | null> => {
	try {
		return readManifestJson(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')));
	} catch {
		return null;
	}
};

const built = (id: string, dir: string, manifest: ManifestJson): Built | BuildRejected => {
	const genId = GenerationId.parse(id);
	const genDir = FsPath.parse(dir);
	if (genId instanceof InvalidGenerationId || genDir instanceof InvalidPath) {
		return new BuildRejected([new CompileFailed(Detail.of(`세대의 id 나 폴더가 올바르지 않다: ${id} ${dir}`))]);
	}
	return new Built(new Generation(genId, genDir, Manifest.of(manifest)));
};

/** 세대를 만들어 임시 폴더에 쓴 뒤 세대 폴더로 이름을 바꾼다. 실패하면 임시 폴더를 지운다. */
async function writeGeneration(
	prepared: Prepared,
	id: string,
	cacheDir: string,
	log: BuildLog
): Promise<Built | BuildRejected> {
	const vite = await import('vite');
	const gens = generationsDir(cacheDir);
	await mkdir(gens, { recursive: true });
	const tmp = await mkdtemp(join(gens, `.tmp-${id}-`));
	try {
		const rejected: Rejection[] = [];
		const base = await viteConfig({ prepared, cacheDir, log }, rejected);
		const playerHtml = await realOrSame(join(prepared.hubRoot, PLAYER_DIR, PLAYER_HTML));
		const collected: Collected = { player: null, scenes: new Map() };
		const input: Record<string, string> = { [PLAYER_INPUT]: playerHtml };
		for (const scene of prepared.scenes) input[scene.id] = sceneEntryId(scene.id);
		try {
			await vite.build({
				...base,
				plugins: [...(base.plugins ?? []), collectPlugin(playerHtml, collected)],
				build: {
					...base.build,
					outDir: tmp,
					emptyOutDir: true,
					reportCompressedSize: false,
					modulePreload: { polyfill: false },
					rolldownOptions: {
						input,
						// 플레이어는 장면 모듈을 주소로 불러오므로 묶는 쪽이 보기엔 쓰는 곳이 없다. 진입점의 export 를 지키게 한다
						preserveEntrySignatures: 'strict',
						output: {
							entryFileNames: (chunk) =>
								sceneIdOfFacade(chunk.facadeModuleId) === null ? 'assets/[name]-[hash].js' : 'scenes/[name]-[hash].js',
							chunkFileNames: 'chunks/[name]-[hash].js',
							assetFileNames: 'assets/[name]-[hash][extname]'
						}
					}
				}
			});
		} catch (error) {
			if (rejected.length > 0) return new BuildRejected(rejected);
			return new BuildRejected([new CompileFailed(Detail.of(errorText(error)))]);
		}
		if (collected.player === null) {
			return new BuildRejected([new CompileFailed(Detail.of('플레이어의 진입 청크를 찾지 못했다'))]);
		}

		// 테마의 theme.css 는 해시 이름으로 싣는다
		const themes: ManifestJson['themes'] = {};
		await mkdir(join(tmp, 'themes'), { recursive: true });
		for (const theme of prepared.themes) {
			const bytes = await readFile(theme.file);
			const name = `themes/${theme.id}-${hashName(bytes)}.css`;
			await writeFile(join(tmp, name), bytes);
			themes[theme.id] = { css: name };
		}

		const scenes: ManifestJson['scenes'] = {};
		for (const scene of prepared.scenes) {
			const out = collected.scenes.get(scene.id);
			if (out === undefined) {
				return new BuildRejected([new CompileFailed(Detail.of(`장면 청크를 찾지 못했다: ${scene.id}`))]);
			}
			scenes[scene.id] = { js: out.js, css: out.css, preview: prepared.previews.get(scene.id) ?? null };
		}
		const manifest: ManifestJson = { id, player: collected.player, scenes, themes };
		await writeFile(join(tmp, 'manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`);

		const dir = join(gens, id);
		try {
			await rename(tmp, dir);
		} catch (error) {
			// 다른 빌드가 같은 세대를 먼저 만들었으면 그것을 쓴다
			const existing = await readManifest(dir);
			if (existing === null) throw error;
			return built(id, dir, existing);
		}
		return built(id, dir, manifest);
	} finally {
		await rm(tmp, { recursive: true, force: true });
	}
}

/**
 * 세대를 만든다. 검사를 모두 통과한 뒤 세대 id 를 계산하고 캐시를 찾는다. 그래서 캐시가 거절될 소스에 앞 성공을 내주지 않는다.
 * 실패한 빌드는 세대 폴더를 남기지 않는다.
 */
export async function buildGeneration(
	req: BuildRequestJson,
	listScenes: ListScenes,
	log: BuildLog = stderrLog
): Promise<BuildJson> {
	// 진단의 경로를 바꿀 폴더는 빌드마다 한 번 푼다
	const scope = pathScopeOf(req);
	const prepared = await prepare(req, listScenes, log);
	if (prepared instanceof BuildRejected) return toBuildJson(prepared, scope);
	const files = await readTrackedFiles(prepared.hubRoot, prepared.contentRoot);
	const id = generationId(await hubVersion(prepared.hubRoot), files);
	const dir = join(generationsDir(req.cacheDir), id);
	const cached = await readManifest(dir);
	if (cached !== null) return toBuildJson(built(id, dir, cached), scope);
	return toBuildJson(await writeGeneration(prepared, id, req.cacheDir, log), scope);
}

export type SingleFileJson =
	| { ok: true; js: string; css: string; leftovers: string[] }
	| { ok: false; errors: BuildErrorJson[] };

/**
 * 굽기. 세대 빌드와 같은 플러그인과 같은 Svelte 옵션으로 청크 하나를 만든다. entry 는 boot(scenes) 를 내보내는 모듈의
 * 절대 경로다. 진입점은 빌더가 만든 가상 모듈 하나이고, 그 모듈이 entry 의 boot 와 sceneIds 의 장면 진입 모듈을 부른다.
 * leftovers 는 한 파일에 들지 못한 출력(그림 등)의 이름이다.
 */
export async function buildSingleFile(
	req: BuildRequestJson & { entry: string; sceneIds: string[] },
	listScenes: ListScenes,
	log: BuildLog = stderrLog
): Promise<SingleFileJson> {
	const scope = pathScopeOf(req);
	const prepared = await prepare(req, listScenes, log);
	if (prepared instanceof BuildRejected) return { ok: false, errors: rejectionsJson(prepared.rejections, scope) };
	const missing = req.sceneIds.filter((id) => !prepared.scenes.some((s) => s.id === id));
	if (missing.length > 0) {
		const unknown = missing.map((id) => new CatalogInvalid(Detail.of(`목록에 없는 장면이다: ${id}`)));
		return { ok: false, errors: rejectionsJson(unknown, scope) };
	}
	const vite = await import('vite');
	const rejected: Rejection[] = [];
	const base = await viteConfig({ prepared, cacheDir: req.cacheDir, log, single: req }, rejected);
	let result: Awaited<ReturnType<typeof vite.build>>;
	try {
		result = await vite.build({
			...base,
			build: {
				...base.build,
				write: false,
				reportCompressedSize: false,
				modulePreload: { polyfill: false },
				rolldownOptions: {
					input: { main: SINGLE_ENTRY },
					output: { codeSplitting: false }
				}
			}
		});
	} catch (error) {
		const why = rejected.length > 0 ? rejected : [new CompileFailed(Detail.of(errorText(error)))];
		return { ok: false, errors: rejectionsJson(why, scope) };
	}
	const outputs = Array.isArray(result) ? result : 'output' in result ? [result] : [];
	let js = '';
	let css = '';
	const leftovers: string[] = [];
	for (const item of outputs.flatMap((o) => o.output)) {
		if (item.type === 'chunk' && item.isEntry) js += item.code;
		else if (item.type === 'asset' && item.fileName.endsWith('.css')) css += String(item.source);
		else leftovers.push(item.fileName);
	}
	return { ok: true, js, css, leftovers };
}

