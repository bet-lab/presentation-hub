import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { InlineConfig, Logger, Plugin, Rolldown } from 'vite';
import { bakeCode } from './bake-code.server.ts';
import {
	AsyncCss,
	Built,
	BuildRejected,
	CatalogInvalid,
	CompileFailed,
	DuplicateThemeId,
	Generation,
	MachineFailure,
	SceneMetaProcessFailure,
	SceneMetaTimeout,
	SceneDefinitionInvalid,
	ThemeOutsideRoot,
	type Rejection
} from './build.model.ts';
import { asWritten, codeMaps, hasMark, markCode, withoutMarks } from './code-place.server.ts';
import { drawingCodes, withoutFolders } from './drawing-code.server.ts';
import { scopeClass } from './drawing-style.server.ts';
import { installGeneration } from './generation-files.server.ts';
import { withGenerationJob } from './generation-use.server.ts';
import { checkContentPackage, declaredPackages, ensureInstalled } from './content-package.server.ts';
import {
	ContentPackage,
	ContentScenes,
	Detail,
	DrawingSignatures,
	FsPath,
	GenerationId,
	InvalidGenerationId,
	InvalidPath,
	Manifest,
	SceneName,
	ThemeName,
	TrackedPath,
	type DrawingSignaturesJson,
	type ManifestJson
} from './generation.values.ts';
import {
	readManifestJson,
	rejectedBuild,
	rejectionsJson,
	toBuildJson,
	type BuildErrorJson,
	type SkippedJson,
	type BuildJson,
	type SceneMetaListJson,
	type PathScopeJson,
	type BuildRequestJson
} from './generation.wire.ts';
import { pinOf, type FailedPinJson } from './pinned-scene.values.ts';
import { capturePins, copiedFiles, mayUse, neededPins, pinKeys, readPins, withoutIgnored, type NeededPin } from './pinned-scenes.server.ts';
import { machineTrouble, twice } from './machine-trouble.server.ts';
import type { ListScenes, SceneListJson, ThemeContractJson } from './ports.ts';
import { pathScopeOf, withSnapshotRoots } from './path-scope.server.ts';
import { checkSceneCss } from './scene-css.server.ts';
import { evaluateSceneMetas, metaBuild, type SceneMetaFailure } from './scene-meta.server.ts';
import { sceneEntryId, sceneGuard, sceneIdOfFacade, SINGLE_ENTRY, type SceneRootJson, type SingleEntry } from './resolve-plugin.server.ts';
import { captureSources, checkSceneIds, findForbiddenApis, generationId, sameSources, sceneInputs, sceneOfFile, snapshotRoots, sourceDigest, type SourceSnapshot, type TrackedFile } from './scene-source.server.ts';
import { sheetText } from './style-refs.server.ts';
import { SCENE_COMPILER_OPTIONS, sceneDynamicOptions } from './svelte-options.server.ts';
import { checkThemes, listThemes, themeMetadata, writeThemes, type PassedTheme, type ThemeFile } from './theme-build.server.ts';

// 플레이어와 모든 장면·테마를 프로덕션 조건으로 묶어 세대를 만든다(설계 5.2절).
// vite 와 Svelte 플러그인은 빌드 함수 안에서 불러온다. 서버가 쓰는 builder-process.server.ts 와 같은 공개 면에서 나가므로,
// 맨 위에서 불러오면 서버 프로세스에 vite 가 실린다.

type SceneJson = SceneListJson['scenes'][number];

/** 설치와 Vite 의 기록을 받는 곳. 빌더 프로세스에서는 표준 오류이고, 시험은 제 버퍼를 준다 */
export type BuildLog = (text: string) => void;

const stderrLog: BuildLog = (text) => {
	process.stderr.write(text);
};

/** 빌드 전 검사를 모두 통과한 소스. themes 는 아직 테마 정적 검사를 거치지 않은 것이다 */
type Prepared = {
	hubRoot: string;
	snapshot: SourceSnapshot;
	scenes: SceneJson[];
	previews: Map<string, unknown>;
	themes: ThemeFile[];
	roots: SceneRootJson[];
	/** 같은 소스라도 빌드마다 자리가 다를 수 있는 폴더(사본, 내용 폴더, 내용의 설치 폴더). 서명과 CSS 클래스 이름에는 그 안의 경로만 넣는다 */
	folders: string[];
	/** 이 세대에 드는 커밋에 묶은 장면. 꺼내서 scenes 에 더하는 것은 묶기 직전이다(withPins) */
	pins: { repository: string; needed: NeededPin[] };
};

const PLAYER_DIR = join('src', 'apps', 'player');
const PLAYER_HTML = 'player.html';
const PLAYER_INPUT = '_player';

const errorText = (error: unknown): string =>
	stripVTControlCharacters(error instanceof Error ? error.message : String(error));

/** Rolldown 의 위치 정보와 본문에 있는 작업 폴더 기준 이름을 절대 경로로 맞춘 뒤 공통 경로 처리에 넘긴다. */
function compilerError(error: unknown, scenes: SceneJson[]): CompileFailed {
	const names = new Map<string, string>();
	/** 가상 모듈과 URL 은 파일이 아니다. 플러그인에 따라 파일명이 id, filename, loc.file 로 온다. */
	const add = (file: unknown): void => {
		if (typeof file !== 'string' || !file || file.includes('\0') || /^\w+:\/\//.test(file)) return;
		const absolute = resolve(file);
		const local = relative(process.cwd(), absolute).replaceAll('\\', '/');
		if (local) names.set(local, absolute);
	};
	const diagnostics: unknown[] = [error];
	if (error instanceof Error && 'errors' in error && Array.isArray(error.errors)) diagnostics.push(...error.errors);
	for (const diagnostic of diagnostics) {
		if (typeof diagnostic !== 'object' || diagnostic === null) continue;
		if ('id' in diagnostic) add(diagnostic.id);
		if ('filename' in diagnostic) add(diagnostic.filename);
		if ('loc' in diagnostic && typeof diagnostic.loc === 'object' && diagnostic.loc && 'file' in diagnostic.loc) {
			add(diagnostic.loc.file);
		}
	}
	// 소스 행과 주소 안의 같은 글자는 보존한다. 경로가 여러 번 나오는 import 추적도 모두 바꾼다.
	const lines = errorText(error).split('\n').map((line) => {
		if (/^\s*\d+\s*│/.test(line)) return line;
		for (const [local, absolute] of names) {
			const escaped = local.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			const pattern = new RegExp(`(^|[\\s"'(\\[])(?:\\./)?${escaped}(?=$|[\\s:"')\\]])`, 'g');
			line = line.replace(pattern, (_match, prefix: string) => prefix + absolute);
		}
		return line;
	});
	const owners = new Set([...names.values()].map((file) => sceneOfFile(scenes, file)?.text));
	const [owner] = owners;
	return new CompileFailed(Detail.of(lines.join('\n')), owners.size === 1 && owner ? SceneName.of(owner) : undefined);
}

const realOrSame = async (path: string): Promise<string> => {
	try {
		return await realpath(path);
	} catch {
		return path;
	}
};

// ---------- 빌드 전 검사 ----------

const readPreview = async (path: string): Promise<{ value: unknown } | { error: string }> => {
	try {
		return { value: JSON.parse(await readFile(path, 'utf8')) };
	} catch (error) {
		return { error: errorText(error) };
	}
};

/**
 * 차례: 내용 package.json 검사 → 설치(표식이 낡았으면) → 장면 목록 → 테마 → 장면 파일의 AST 검사 → 장면 CSS 검사(계약이 있을 때).
 * 거절은 단계 안에서 모두 모은다. 앞 단계가 거절되면 뒤 단계는 돌리지 않는다(설치 없이 목록을 만들어도 뜻이 없다).
 */
async function prepare(
	hubRoot: string,
	contentRoot: string,
	snapshot: SourceSnapshot,
	listScenes: ListScenes,
	themeContract: ThemeContractJson | null,
	log: BuildLog,
	skipped: SkippedJson[],
	{ isolatedInstall, pins }: BuildRequestJson
): Promise<Prepared | BuildRejected> {
	const declared = await checkContentPackage(snapshot.content);
	if (declared.length > 0) return new BuildRejected(declared);
	const installed = await ensureInstalled(contentRoot, snapshot.content, log, isolatedInstall === true);
	if (installed !== null) return new BuildRejected([installed]);

	// 사본에 넣지 못한 장면 파일(끊긴 링크 등). 묶은 장면과 견줄 때 저장한 폴더를 바로 읽는 감시와 같은 답을 내게 한다
	const left = skipped.flatMap(({ root, path }): [string, null][] => (root === 'content' ? [[path.split(sep).join('/'), null]] : []));
	const hubScenes = join(snapshot.hub, 'src', 'scenes');
	const contentScenes = join(snapshot.content, 'scenes');
	const listed = await listScenes({ hubScenes, contentScenes });
	for (const item of listed.skipped) skipped.push(item);
	if (!listed.ok) {
		return new BuildRejected(listed.errors.map(({ message, scene }) =>
			new CatalogInvalid(Detail.of(message), scene === null ? undefined : SceneName.of(scene))
		));
	}
	const scenes = listed.list.scenes;

	const rejections: Rejection[] = [];
	const hubThemes = await listThemes('hub-src', snapshot);
	const contentThemes = await listThemes('content', snapshot);
	for (const theme of contentThemes) {
		if (hubThemes.some((h) => h.id === theme.id)) rejections.push(new DuplicateThemeId(ThemeName.of(theme.id)));
	}

	const forbidden = await findForbiddenApis(scenes, snapshot.sources);
	rejections.push(...forbidden.rejections);
	for (const { scene, text } of forbidden.unreadable) {
		rejections.push(new CompileFailed(Detail.of(`Svelte 파일을 읽지 못했다: ${text}`), SceneName.of(scene)));
	}
	rejections.push(...(await checkSceneIds(scenes)));
	if (themeContract !== null) rejections.push(...(await checkSceneCss(scenes, snapshot.sources, themeContract)));

	const previews = new Map<string, unknown>();
	for (const scene of scenes) {
		if (scene.preview === null) {
			previews.set(scene.id, null);
			continue;
		}
		const read = await readPreview(scene.preview);
		if ('error' in read) {
			rejections.push(new CompileFailed(Detail.of(`${scene.id} 의 preview.json 을 읽지 못했다: ${read.error}`), SceneName.of(scene.id)));
		} else {
			previews.set(scene.id, read.value);
		}
	}
	if (rejections.length > 0) return new BuildRejected(rejections);

	const wanted = pins ?? await readPins(contentRoot);
	const files = snapshot.files.flatMap(({ path, target, bytes }): [string, Uint8Array | null][] =>
		path.root instanceof ContentScenes ? [[path.path, target === undefined || target === path.path ? bytes : null]] : []);
	const current = (ignored?: ReadonlySet<string>) => copiedFiles([...files, ...left].filter(([path]) => !ignored?.has(path.normalize('NFC'))));
	// 후보의 사본에는 저장소가 없고 무시한 파일도 없다
	const ownFiles = wanted.kept.length > 0 && await realOrSame(wanted.repository) === contentRoot
		? withoutIgnored(contentRoot, mayUse(files.flatMap(([path, bytes]) => (bytes ? [[path, bytes]] : []))), current)
		: current();
	const needed = await neededPins(wanted, ownFiles, async (id) => scenes.some((scene) => scene.id === id && scene.root === 'hub'));

	const contentInstall = await realOrSame(join(contentRoot, 'node_modules'));
	return {
		hubRoot,
		snapshot,
		scenes,
		previews,
		themes: [...hubThemes, ...contentThemes],
		// 맨 이름이 풀려 닿아도 되는 설치 폴더. 링크를 푼 실제 경로로 견준다
		roots: [
			{
				sceneRoot: hubScenes,
				packageDir: snapshot.hub,
				original: hubRoot,
				install: await realOrSame(join(hubRoot, 'node_modules')),
				declared: await declaredPackages(hubRoot)
			},
			{
				sceneRoot: contentScenes,
				packageDir: snapshot.content,
				original: contentRoot,
				install: contentInstall,
				declared: await declaredPackages(snapshot.content)
			}
		],
		folders: [dirname(snapshot.hub), contentRoot, contentInstall],
		pins: { repository: wanted.repository, needed }
	};
}

// ---------- 커밋에 묶은 장면 ----------

/** 사본 폴더에서 커밋마다의 장면을 두는 자리 */
const PINNED_DIR = 'pinned';
const isPinned = (scene: { id: string }): boolean => pinOf(scene.id) !== null;
const sceneOf = (rejection: Rejection): string => ('scene' in rejection ? rejection.scene?.text ?? '' : '');

const failedPin = (name: string, rejections: readonly Rejection[], scope: PathScopeJson): FailedPinJson => {
	const [first, ...rest] = rejectionsJson(rejections, scope).map((error) => error.message);
	return { name, message: `${first ?? '까닭을 알 수 없다.'}${rest.length > 0 ? ` (같은 코드에서 ${rest.length}건 더)` : ''}` };
};

/**
 * 묶은 장면을 커밋에서 꺼내 지금 장면 뒤에 더한다. 지금 장면과 같은 정적 검사를 저마다 거치고, 걸린 것은 그것만 뺀다.
 * 들어올 때의 허브에서는 통과했어도 그 뒤 장면 계약이 달라졌을 수 있다.
 */
async function withPins(
	prepared: Prepared,
	pins: readonly NeededPin[],
	themeContract: ThemeContractJson | null,
	scope: PathScopeJson
): Promise<{ prepared: Prepared; failed: FailedPinJson[] }> {
	const missing = pins.flatMap(({ name, problem }) => (problem === null ? [] : [{ name, message: problem }]));
	const found = pins.filter((pin) => pin.problem === null);
	const content = prepared.roots.at(-1);
	if (found.length === 0 || content === undefined) return { prepared, failed: missing };
	const sources = new Map(prepared.snapshot.sources);
	const captured = await capturePins({
		pins: found, repository: prepared.pins.repository, sources, install: join(content.original, 'node_modules'),
		dir: join(dirname(prepared.snapshot.hub), PINNED_DIR), packageJson: await readFile(join(content.packageDir, 'package.json'))
	});
	const failed = [...missing, ...captured.failed];
	const scenes: SceneJson[] = [];
	for (const scene of captured.scenes) {
		const forbidden = await findForbiddenApis([scene], sources);
		const rejections: Rejection[] = [
			...forbidden.rejections,
			...forbidden.unreadable.map(({ text }) => new CompileFailed(Detail.of(`Svelte 파일을 읽지 못했다: ${text}`), SceneName.of(scene.id))),
			// 선언의 id 는 폴더 이름과 견준다
			...await checkSceneIds([{ id: pinOf(scene.id)?.scene ?? scene.id, dir: scene.dir }]),
			...(themeContract === null ? [] : await checkSceneCss([scene], sources, themeContract))
		];
		if (rejections.length > 0) failed.push(failedPin(scene.id, rejections, scope));
		else scenes.push(scene);
	}
	return {
		failed,
		prepared: {
			...prepared,
			snapshot: { ...prepared.snapshot, sources },
			scenes: [...prepared.scenes, ...scenes],
			roots: [...prepared.roots, ...captured.packages.map((packageDir) => ({
				...content, packageDir, sceneRoot: join(packageDir, 'scenes')
			}))]
		}
	};
}

const without = (scenes: readonly SceneJson[], failed: readonly FailedPinJson[]): SceneJson[] =>
	scenes.filter(({ id }) => !failed.some(({ name }) => name === id));

/**
 * 묶은 장면 때문에 묶기가 실패하면 그것만 빼고 다시 묶는다. 지금 장면의 잘못이면 그대로 거절한다.
 * 묶는 쪽은 처음 만난 오류 하나만 알린다. 오류가 가리킨 장면은 그것만 따로 묶어 확인하고, 가리키지 않으면 반씩 나눠 찾는다.
 * 여기서 뺀 장면은 세대에 실패로 남아 같은 입력으로는 다시 지어지지 않는다. 그래서 따로 묶어도 실패한 것만 뺀다.
 * pack 과 probe 는 기기의 사정으로 실패하면 던진다. 그때는 어느 장면도 빼지 않는다.
 */
async function withoutBroken<T extends object>(
	prepared: Prepared,
	scope: PathScopeJson,
	pack: (prepared: Prepared) => Promise<T | BuildRejected>,
	probe: (prepared: Prepared) => Promise<unknown>
): Promise<{ packed: T; prepared: Prepared; failed: FailedPinJson[] } | BuildRejected> {
	const ownFault = ({ rejections }: BuildRejected): boolean =>
		rejections.some((rejection) => sceneOf(rejection) !== '' && pinOf(sceneOf(rejection)) === null);
	/** 오류가 가리킨 장면 가운데 따로 묶어도 실패하는 것 */
	const confirm = async ({ rejections }: BuildRejected, group: readonly SceneJson[]): Promise<FailedPinJson[]> => {
		const named = new Set(rejections.map(sceneOf));
		const found: FailedPinJson[] = [];
		for (const scene of group.filter(({ id }) => named.has(id))) {
			const alone = await probe({ ...prepared, scenes: [scene] });
			if (alone instanceof BuildRejected) found.push(failedPin(scene.id, alone.rejections, scope));
		}
		return found;
	};
	/** 묶은 장면만 모은 무리에서 깨진 것을 모두 찾는다. 함께일 때만 실패하는 무리에서는 하나도 나오지 않는다 */
	const search = async (group: SceneJson[]): Promise<FailedPinJson[]> => {
		if (group.length === 0) return [];
		const tried = await probe({ ...prepared, scenes: group });
		if (!(tried instanceof BuildRejected)) return [];
		if (group.length === 1) return group.map(({ id }) => failedPin(id, tried.rejections, scope));
		const found = await confirm(tried, group);
		if (found.length > 0) return [...found, ...await search(without(group, found))];
		const half = Math.ceil(group.length / 2);
		return [...await search(group.slice(0, half)), ...await search(group.slice(half))];
	};

	const failed: FailedPinJson[] = [];
	let rest = prepared;
	let packed = await pack(rest);
	for (let first = true; packed instanceof BuildRejected; first = false) {
		const pins = rest.scenes.filter(isPinned);
		if (pins.length === 0 || ownFault(packed)) return packed;
		// 깨진 것은 대개 하나다. 가리킨 것만 빼고 다시 묶어 보고, 또 실패하면 남은 것에서 모두 찾는다
		const broken = await confirm(packed, pins);
		if (!first || broken.length === 0) broken.push(...await search(without(pins, broken)));
		if (broken.length === 0) {
			// 따로는 모두 묶인다. 한때의 실패였는지 전부를 다시 묶어 본다
			const again = await pack(rest);
			if (!(again instanceof BuildRejected)) return { packed: again, prepared: rest, failed };
			if (ownFault(again)) return again;
			// 함께는 묶을 수 없다. 어느 것의 잘못인지 가릴 수 없어 지금 장면을 지키는 쪽을 고른다
			broken.push(...pins.map(({ id }) => failedPin(id, again.rejections, scope)));
		}
		failed.push(...broken);
		rest = { ...rest, scenes: without(rest.scenes, broken) };
		packed = await pack(rest);
	}
	return { packed, prepared: rest, failed };
}

/**
 * 다시 해도 기기의 사정으로 실패했으면 이번 빌드만 거절한다. 세대를 남기지 않으므로 앞 세대가 그대로 쓰이고, 다음 저장이 다시 짓는다.
 */
async function orRejected<T>(work: () => Promise<T>): Promise<T | BuildRejected> {
	try {
		return await work();
	} catch (error) {
		if (!machineTrouble(error)) throw error;
		return new BuildRejected([new MachineFailure(Detail.of(`기기의 사정으로 빌드를 마치지 못했다. 다시 저장하면 새로 짓는다. ${errorText(error)}`))]);
	}
}

// ---------- 허브 판 ----------

const run = (command: string, args: string[]): Promise<string | null> =>
	new Promise((resolve) => {
		// 내용 저장소의 Git 환경이 허브 판과 세대 id를 바꾸지 않게 한다.
		const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
		execFile(command, args, { encoding: 'utf8', env }, (error, stdout) => resolve(error === null ? stdout : null));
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

/** 감시 빌드와 굽기가 같은 사본에 같은 세대 id 를 매긴다. pins 는 넣을 묶은 장면의 열쇠(pinKeys)다 */
export async function snapshotId(prepared: Pick<Prepared, 'hubRoot' | 'snapshot'>, bake: string, pins: readonly string[] = []) {
	return generationId(
		`render-v5:${bake}:${await hubVersion(prepared.hubRoot)}${pins.length > 0 ? `:pins:${pins.join(',')}` : ''}`, prepared.snapshot.files
	);
}

async function buildIdentity(prepared: Prepared) {
	const bake = await bakeCode(prepared.hubRoot);
	return { id: await snapshotId(prepared, bake, pinKeys(prepared.pins.needed)), bake };
}

// ---------- Vite ----------

// Vite 의 기록은 기록처(빌더 프로세스에서는 표준 오류)로 보낸다. 빌더의 표준 출력에는 답 한 줄만 쓴다.
// 진행 기록(info)은 싣지 않는다. 실패의 까닭은 답의 errors 에 실린다.
const viteLogger = (log: BuildLog): Logger => {
	const warned = new Set<string>();
	const write = (msg: string): void => {
		log(`${withoutMarks(msg)}\n`);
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
	modules?: Map<string, Set<string>>;
	styles?: Map<string, Set<string>>;
	prepared: Prepared;
	cacheDir: string;
	log: BuildLog;
	single?: SingleEntry;
	/** 장면 메타를 얻는 묶음. 장면 진입 모듈이 메타만 내보낸다 */
	meta?: boolean;
	/** 줄을 표시해 묶는 파일마다 표시한 글. 경고를 원본의 자리로 되돌릴 때 쓴다 */
	marked?: ReadonlyMap<string, string>;
};

/**
 * 세대 빌드와 굽기가 함께 쓰는 설정. 허브의 Vite 설정을 읽지 않는다(configFile: false).
 * root 는 플레이어 HTML 의 폴더이고, base './' 로 플레이어 HTML 과 CSS 가 세대 폴더 기준으로 자산을 찾는다.
 */
async function viteConfig(ctx: ViteContext, rejected: Rejection[]): Promise<InlineConfig> {
	await ctx.prepared.snapshot.materializeAssets();
	const { svelte } = await import('@sveltejs/vite-plugin-svelte');
	const { defaultClientConditions } = await import('vite');
	const { hubRoot, scenes, roots, folders } = ctx.prepared;
	const guard = sceneGuard({
		hub: {
			root: hubRoot,
			src: join(hubRoot, 'src'),
			install: await realOrSame(join(hubRoot, 'node_modules')),
			sceneKit: await realOrSame(join(hubRoot, 'node_modules', '@presentation-hub', 'scene-kit'))
		},
		roots,
		sources: ctx.prepared.snapshot.sources,
		modules: ctx.modules,
		styles: ctx.styles,
		scenes: scenes.map((s) => ({ id: s.id, dir: s.dir, entry: s.entry })),
		single: ctx.single,
		meta: ctx.meta,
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
		// Vite는 mode와 별개로 NODE_ENV를 보고 패키지의 조건부 내보내기를 고른다.
		// 시험 허브에서도 세대와 구운 파일이 같은 운영판 Svelte 런타임을 쓰게 한다.
		resolve: {
			conditions: defaultClientConditions.map((condition) => (condition === 'development|production' ? 'production' : condition))
		},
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
				// 장면 CSS 검사와 같은 옵션이다(svelte-options.server.ts). 컴포넌트의 CSS 해시에는 매번 다른 스냅샷 폴더 이름을 넣지 않는다.
				// 내용이 설치한 패키지의 컴포넌트는 rootDir 밖이라 절대 경로로 온다.
				compilerOptions: {
					...SCENE_COMPILER_OPTIONS, rootDir: dirname(ctx.prepared.snapshot.hub),
					cssHash: ({ filename }) => scopeClass(withoutFolders(filename, folders))
				},
				// .svelte.ts 모듈은 플러그인이 컴파일 직전에 환경에서 dev를 다시 정한다.
				dynamicCompileOptions: ({ filename }) => ({ ...SCENE_COMPILER_OPTIONS, ...sceneDynamicOptions(filename) }),
				onwarn: (warning, print) => print(asWritten(warning, ctx.marked?.get(warning.filename ?? '')))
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

/** 동적 청크와 그 정적 의존성을 검사한다. Vite 가 CSS 전용 청크를 지우기 전에 실행한다. */
function checkAsyncCss(failures: AsyncCss[]): Plugin {
	return {
		name: 'presentation-hub:async-css',
		generateBundle: {
			order: 'pre',
			handler(_options, bundle) {
				for (const entry of Object.values(bundle)) {
					if (entry.type !== 'chunk') continue;
					const id = sceneIdOfFacade(entry.facadeModuleId);
					if (id === null) continue;
					const pending = new Set([entry.fileName]);
					for (const name of pending) {
						const chunk = bundle[name];
						if (chunk?.type !== 'chunk' || !chunk.viteMetadata?.importedCss) {
							return this.error('장면 청크에서 스타일 의존성을 확인할 수 없다.');
						}
						for (const file of chunk.dynamicImports) {
							if (cssOf(bundle, file).length > 0) {
								failures.push(new AsyncCss(SceneName.of(id)));
								this.error('동적으로 불러오는 청크에 CSS 가 있다.');
							}
							pending.add(file);
						}
						for (const file of chunk.imports) pending.add(file);
					}
				}
			}
		}
	};
}

const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

// 진입점마다 정적·동적 공용 청크와 Vite가 내보낸 CSS·자산을 따라간다. 순환 참조는 한 번만 센다.
function outputDigest(bundle: Rolldown.OutputBundle, entry: string): string {
	const files = new Set([entry]);
	for (const name of files) {
		const item = bundle[name];
		if (item?.type !== 'chunk') continue;
		for (const file of [...item.imports, ...item.dynamicImports,
			...(item.viteMetadata?.importedCss ?? []), ...(item.viteMetadata?.importedAssets ?? [])]) files.add(file);
	}
	const hash = createHash('sha256');
	for (const name of [...files].sort()) {
		const item = bundle[name];
		const data = item?.type === 'chunk' ? item.code : item?.source;
		hash.update(JSON.stringify([name, data === undefined ? null : digest(data)]));
	}
	return hash.digest('hex');
}

// 폴더 순회를 멈춘 상위 폴더 링크도 CSS가 글꼴 주소로 쓸 수 있다. 검사한 사본에서 세대에 쓴 경로와 바이트를 서명한다.
function themeSignature(theme: PassedTheme): [string, string] {
	const signature = digest(JSON.stringify({
		id: theme.id, css: digest(theme.css), tokens: theme.tokens ? digest(theme.tokens) : null,
		fonts: theme.fonts.map(({ path, bytes }) => [path, digest(bytes)]),
		fontNotices: theme.fontNotices
	}));
	return [theme.id, signature];
}

/** 묶은 장면마다 실제로 쓴 파일. 커밋 폴더의 경로를 지금 내용의 같은 경로로 적어, 지금 장면이 쓴 파일과 바로 견준다 */
function pinnedSources(prepared: Prepared, modules: ReadonlyMap<string, Set<string>>): Map<string, TrackedFile[]> {
	const found = new Map<string, TrackedFile[]>(prepared.scenes.filter(isPinned).map(({ id }) => [id, []]));
	for (const { packageDir, sceneRoot } of prepared.roots.filter((root) => root.packageDir !== prepared.snapshot.content)) {
		for (const [file, owners] of modules) {
			const bytes = prepared.snapshot.sources.get(file);
			const path = bytes && file.startsWith(sceneRoot + sep) ? TrackedPath.parse('content', relative(packageDir, file)) : null;
			if (bytes && path) for (const owner of owners) found.get(owner)?.push({ path, bytes });
		}
	}
	return found;
}

/** 견줄 때 주석과 빈칸을 빼는 시트. 나머지(전처리기의 시트와 그림)는 바이트로 견준다 */
const PLAIN_SHEET = /\.(?:css|pcss|postcss)$/;

/**
 * 함께 실을 수 없는 묶은 장면. .css 의 클래스는 문서 전체에 닿으므로, 같은 파일을 다른 내용으로 부르는 두 장면은 서로의 그림을 바꾼다.
 * 지금 장면의 것을 지키고, 지금 장면이 부르지 않는 파일은 이름이 앞선 묶은 장면의 것을 지킨다. 같은 장면의 두 모습은 클래스 이름을
 * 함께 쓰므로 한쪽만 부르는 파일이 있어도 겹친 것으로 본다. names 는 한 문서에 실을 장면이다
 */
function styleClashes(prepared: Prepared, styles: ReadonlyMap<string, ReadonlySet<string>>, names: readonly string[]): FailedPinJson[] {
	/** 내용 폴더 기준의 이름과 견줄 글. 커밋 폴더의 파일도 지금 내용의 같은 이름이 되고, 허브의 파일은 src/ 로 갈린다 */
	const sheets = (name: string) => new Map([...styles.get(name) ?? []].flatMap((file): [string, string][] => {
		const bytes = prepared.snapshot.sources.get(file);
		const root = prepared.roots.find(({ sceneRoot }) => file.startsWith(sceneRoot + sep));
		return bytes && root ? [[
			relative(root.packageDir, file).split(sep).join('/').normalize('NFC'),
			PLAIN_SHEET.test(file) ? sheetText(bytes.toString('utf8')) : digest(bytes)
		]] : [];
	}));
	const base = new Map<string, { text: string; owner: string }>();
	const looks = new Map<string, { owner: string; files: Map<string, string> }>();
	const failed: FailedPinJson[] = [];
	for (const name of [...names.filter((name) => pinOf(name) === null), ...names.filter((name) => pinOf(name) !== null).sort()]) {
		const [scene, files] = [pinOf(name)?.scene ?? name, sheets(name)];
		const look = looks.get(scene);
		// 겹친 파일과 그 파일을 지킨 장면
		const clashes = new Map([...files].flatMap(([file, text]): [string, string][] => {
			const kept = base.get(file);
			return kept && kept.text !== text ? [[file, kept.owner]] : [];
		}));
		if (look) for (const file of new Set([...files.keys(), ...look.files.keys()])) {
			if (files.get(file) !== look.files.get(file)) clashes.set(file, look.owner);
		}
		if (pinOf(name) === null || clashes.size === 0) {
			for (const [file, text] of files) if (!base.has(file)) base.set(file, { text, owner: name });
			if (!look) looks.set(scene, { owner: name, files });
			continue;
		}
		const owners = [...new Set(clashes.values())];
		const others = owners.map((owner) => {
			const pin = pinOf(owner);
			if (pin === null) return owner === scene ? '현재 컴포넌트' : `현재 컴포넌트 ${owner}`;
			return `${pin.scene === scene ? '같은 이름의 이전 컴포넌트' : `이전 컴포넌트 ${pin.scene}`}(커밋 ${pin.commit.slice(0, 12)})`;
		});
		failed.push({
			name,
			message: `이 컴포넌트가 부르는 .css 파일이 ${others.join(', ')}의 것과 다릅니다(${[...clashes.keys()].sort().join(', ')}). ` +
				'.css 의 클래스는 문서 전체에 닿아 함께 그릴 수 없습니다. 스타일을 Scene.svelte 의 <style> 로 옮기면 그 뒤의 모습부터 남길 수 있습니다.',
			...(owners[0] !== undefined && owners.every((owner) => pinOf(owner) !== null) && { against: owners[0] })
		});
	}
	return failed;
}

type Collected = { digests: Map<string, string>; code: Map<string, string | null>; player: ManifestJson['player'] | null; scenes: Map<string, { js: string; css: string[] }> };

// 출력 묶음에서 플레이어와 장면마다의 파일 이름을 모은다
const collectPlugin = (playerHtml: string, folders: readonly string[], into: Collected): Plugin => ({
	name: 'presentation-hub:collect-generation',
	generateBundle(_options, bundle) {
		const drawingCode = drawingCodes(this, bundle, folders);
		for (const item of Object.values(bundle)) {
			if (item.type !== 'chunk' || !item.isEntry) continue;
			const css = cssOf(bundle, item.fileName);
			into.digests.set(item.fileName, outputDigest(bundle, item.fileName));
			into.code.set(item.fileName, drawingCode(item, css));
			const sceneId = sceneIdOfFacade(item.facadeModuleId);
			if (sceneId !== null) into.scenes.set(sceneId, { js: item.fileName, css });
			else if (item.facadeModuleId === playerHtml) into.player = { html: PLAYER_HTML, js: item.fileName, css };
		}
	}
});

// 세대의 임시 폴더 안에서 메타 묶음을 쓰는 자리. 세대 폴더로 이름을 바꾸기 전에 지운다
const META_DIR = '.scene-meta';

type SceneMetas = Map<string, SceneMetaListJson['scenes'][number]>;

/**
 * 장면마다 scene.ts 의 선언을 평가해 장면 메타를 얻는다. 세대와 같은 플러그인(같은 import 판정, 같은 스냅샷)으로
 * 메타 묶음을 만들고 별도 프로세스에서 부른다. 평가하지 못한 장면과 꼴이 틀린 선언은 scene-definition 으로 모두 거절한다.
 * 커밋에 묶은 장면은 실패한 것만 빼고 그 까닭을 돌려준다.
 */
async function sceneMetas(
	all: Prepared,
	cacheDir: string,
	log: BuildLog,
	dir: string,
	scope: PathScopeJson
): Promise<{ metas: SceneMetas; failed: FailedPinJson[] } | BuildRejected> {
	const vite = await import('vite');
	const pack = async (prepared: Prepared, out = dir): Promise<{ done: true } | BuildRejected> => {
		const rejected: Rejection[] = [];
		const base = await viteConfig({ prepared, cacheDir, log, meta: true }, rejected);
		const entries: Record<string, string> = {};
		for (const scene of prepared.scenes) entries[scene.id] = sceneEntryId(scene.id);
		try {
			// 장면이 하나도 없으면 묶을 것이 없다
			if (prepared.scenes.length > 0) await vite.build({ ...base, build: { ...base.build, ...metaBuild(out, entries) } });
			else await mkdir(out, { recursive: true });
			return { done: true };
		} catch (error) {
			if (machineTrouble(error)) throw error;
			return new BuildRejected(rejected.length > 0 ? rejected : [compilerError(error, prepared.scenes)]);
		}
	};
	const packed = await withoutBroken(
		all, scope, (prepared) => twice(() => pack(prepared)), (prepared) => twice(() => pack(prepared, `${dir}-probe`))
	);
	await rm(`${dir}-probe`, { recursive: true, force: true });
	if (packed instanceof BuildRejected) return packed;
	const { prepared, failed } = packed;
	const metas: SceneMetas = new Map();
	const evaluate = async (ids: readonly string[]): Promise<SceneMetaFailure[]> => {
		const result = await evaluateSceneMetas(dir, ids);
		for (const [id, meta] of result.metas) metas.set(id, meta);
		return result.ok ? [] : result.failures;
	};
	const interrupted = ({ cause, detail }: SceneMetaFailure) => new BuildRejected([
		cause === 'timeout' ? new SceneMetaTimeout(Detail.of(detail)) : new SceneMetaProcessFailure(Detail.of(detail))
	]);
	const invalid = ({ scene, detail }: SceneMetaFailure) => new SceneDefinitionInvalid(SceneName.of(scene), Detail.of(detail));
	let ids = prepared.scenes.map((scene) => scene.id);
	for (;;) {
		const failures = await evaluate(ids);
		if (failures.length === 0) return { metas, failed };
		const own = failures.filter(({ scene, cause }) => cause === 'scene' && pinOf(scene) === null);
		if (own.length) return new BuildRejected(own.map(invalid));
		for (const failure of failures) {
			// 끊긴 것만으로는 장면의 잘못인지 모른다. 그 장면만 새 제한 시간으로 다시 평가한다. 혼자서도 결과를 남기지 못했으면
			// 바로 이어서 장면 없이 평가해 본다. 그것이 되면 프로세스를 죽이는 장면이고, 안 되면 기기의 사정이다
			const [last] = failure.cause === 'scene' ? [failure] : await evaluate([failure.scene]);
			if (!last) continue;
			if (last.cause !== 'scene' && (machineTrouble(last.detail) || !(await evaluateSceneMetas(dir, [])).ok)) return interrupted(last);
			if (pinOf(last.scene) === null) return new BuildRejected([invalid(last)]);
			failed.push(failedPin(last.scene, [invalid(last)], scope));
		}
		// 끝나지 않은 장면 뒤의 것은 아직 평가하지 못했다
		ids = ids.filter((id) => !metas.has(id) && !failed.some(({ name }) => name === id));
		if (ids.length === 0) return { metas, failed };
	}
}

/** 세대 폴더들이 놓이는 곳. 세대 파일을 내주는 serve.server.ts 도 같은 자리를 본다 */
export const generationsDir = (cacheDir: string): string => join(cacheDir, 'generations');

/**
 * 세대 폴더의 목록을 읽은 결과. absent 는 파일이 없는 것, malformed 는 읽혔지만 JSON 이 아니거나 꼴이 다른 것,
 * unreadable 은 읽기 자체가 실패한 것이다. 앞의 둘은 그 폴더를 내줄 수 없다는 뜻이고, unreadable 은 폴더가 멀쩡한지
 * 알 수 없다는 뜻이다.
 */
type ManifestRead =
	| { state: 'ok'; manifest: ManifestJson }
	| { state: 'absent' }
	| { state: 'malformed' }
	| { state: 'unreadable'; error: unknown };

const isMissing = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');

const readManifest = async (dir: string): Promise<ManifestRead> => {
	let text: string;
	try {
		text = await readFile(join(dir, 'manifest.json'), 'utf8');
	} catch (error) {
		return isMissing(error) ? { state: 'absent' } : { state: 'unreadable', error };
	}
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return { state: 'malformed' };
	}
	const manifest = readManifestJson(data);
	if (!manifest?.signatures) return { state: 'malformed' };
	const { scenes, themes } = manifest.signatures;
	const covers = (signatures: [string, string][], targets: object) => {
		const names = new Set(signatures.map(([name]) => name));
		return names.size === signatures.length && names.size === Object.keys(targets).length &&
			Object.keys(targets).every((name) => names.has(name));
	};
	if (!covers(scenes, manifest.scenes) || !covers(themes, manifest.themes)) return { state: 'malformed' };
	return { state: 'ok', manifest };
};

/** 읽지 못한 세대 폴더는 건드리지 않는다. 같은 id 의 폴더를 서버가 내주고 있을 수 있다 */
const unreadable = (dir: string, error: unknown): BuildRejected =>
	new BuildRejected([
		new CompileFailed(
			Detail.of(`세대 폴더의 manifest.json 을 읽지 못했다. 폴더는 그대로 뒀다: ${dir}. ${errorText(error)}`)
		)
	]);

const built = (id: string, dir: string, manifest: ManifestJson, drawing?: DrawingSignaturesJson): Built | BuildRejected => {
	const genId = GenerationId.parse(id);
	const genDir = FsPath.parse(dir);
	if (genId instanceof InvalidGenerationId || genDir instanceof InvalidPath) {
		return new BuildRejected([new CompileFailed(Detail.of(`세대의 id 나 폴더가 올바르지 않다: ${id} ${dir}`))]);
	}
	return new Built(new Generation(genId, genDir, Manifest.of(manifest)), drawing && DrawingSignatures.of(drawing));
};

/**
 * 세대를 만들어 임시 폴더에 쓴 뒤 세대 폴더로 이름을 바꾼다. 실패하면 임시 폴더를 지운다.
 * themes 는 테마 정적 검사를 통과한 테마다. 걸린 테마는 세대에 넣지 않는다.
 */
async function writeGeneration(
	current: Prepared,
	themes: readonly PassedTheme[],
	id: string,
	bake: string,
	cacheDir: string,
	log: BuildLog,
	themeContract: ThemeContractJson,
	scope: PathScopeJson
): Promise<Built | BuildRejected> {
	const vite = await import('vite');
	const gens = generationsDir(cacheDir);
	await mkdir(gens, { recursive: true });
	const tmp = await mkdtemp(join(gens, `.tmp-${id}-`));
	try {
		const pinned = await withPins(current, current.pins.needed, themeContract, scope);
		const playerHtml = await realOrSame(join(current.hubRoot, PLAYER_DIR, PLAYER_HTML));
		const sources = dirname(current.snapshot.hub);
		/** probe 는 묶은 장면 하나가 묶이는지만 본다. 파일을 쓰지 않는다 */
		const packOnce = async (prepared: Prepared, marked: boolean, probe: boolean) => {
			const input: Record<string, string> = probe ? {} : { [PLAYER_INPUT]: playerHtml };
			for (const scene of prepared.scenes) input[scene.id] = sceneEntryId(scene.id);
			const rejected: Rejection[] = [];
			const modules = new Map<string, Set<string>>();
			const styles = new Map<string, Set<string>>();
			const texts = new Map<string, string>();
			const base = await viteConfig({ prepared, cacheDir, log, modules, styles, marked: texts }, rejected);
			const asyncCss: AsyncCss[] = [];
			const collected: Collected = { digests: new Map(), code: new Map(), player: null, scenes: new Map() };
			try {
				await vite.build({
					...base,
					plugins: [
						...(marked ? [await markCode(sources, texts)] : []), ...(base.plugins ?? []), checkAsyncCss(asyncCss),
						collectPlugin(playerHtml, prepared.folders, collected)
					],
					build: {
						...base.build,
						outDir: tmp,
						write: !probe,
						emptyOutDir: true,
						sourcemap: 'hidden',
						reportCompressedSize: false,
						modulePreload: { polyfill: false },
						rolldownOptions: {
							input,
							// 플레이어는 장면 모듈을 주소로 불러오므로 묶는 쪽이 보기엔 쓰는 곳이 없다. 진입점의 export 를 지키게 한다
							preserveEntrySignatures: 'strict',
							output: {
								...codeMaps(sources),
								entryFileNames: (chunk) =>
									sceneIdOfFacade(chunk.facadeModuleId) === null ? 'assets/[name]-[hash].js' : 'scenes/[name]-[hash].js',
								chunkFileNames: 'chunks/[name]-[hash].js',
								assetFileNames: 'assets/[name]-[hash][extname]'
							}
						}
					}
				});
			} catch (error) {
				if (machineTrouble(error)) throw error;
				if (asyncCss[0]) return new BuildRejected([asyncCss[0]]);
				if (rejected.length > 0) return new BuildRejected(rejected);
				return { error };
			}
			return { collected, modules, styles };
		};
		const pack = async (prepared: Prepared, probe = false) => {
			// 오류가 인용한 줄에 끼워 넣은 표시가 있으면 적힌 글과 칸 번호가 원본과 다르다. 표시 없이 다시 묶어 원래 오류를 낸다
			let packed = await packOnce(prepared, true, probe);
			if ('error' in packed && hasMark(errorText(packed.error))) packed = await packOnce(prepared, false, probe);
			return 'error' in packed ? new BuildRejected([compilerError(packed.error, prepared.scenes)]) : packed;
		};
		const packed = await withoutBroken(pinned.prepared, scope, (one) => twice(() => pack(one)), (one) => twice(() => pack(one, true)));
		if (packed instanceof BuildRejected) return packed;
		const { collected, modules, styles } = packed.packed;
		const inputs = sceneInputs(current.snapshot, modules);
		const pinnedInputs = pinnedSources(packed.prepared, modules);
		// 앞에서는 닿을 수 있는 폴더를 넉넉히 견주었다. 실제로 쓴 파일이 지금 장면과 모두 같으면 지금 장면으로 그린다
		const samePins = current.pins.needed.flatMap(({ name, written }) => {
			const files = pinnedInputs.get(name);
			return !written && files && sameSources(files, inputs.sources.get(pinOf(name)?.scene ?? '')) ? [name] : [];
		});
		const prepared = { ...packed.prepared, scenes: packed.prepared.scenes.filter((scene) => !samePins.includes(scene.id)) };
		if (collected.player === null) {
			return new BuildRejected([new CompileFailed(Detail.of('플레이어의 진입 청크를 찾지 못했다'))]);
		}

		// 장면 메타. 장면 청크가 다 묶인 뒤에 얻는다(import 판정과 금지 API 검사를 지난 소스만 평가한다)
		const metaDir = join(tmp, META_DIR);
		const evaluated = await sceneMetas(prepared, cacheDir, log, metaDir, scope);
		await rm(metaDir, { recursive: true, force: true });
		if (evaluated instanceof BuildRejected) return evaluated;
		const { metas } = evaluated;
		const failedPins = [
			...pinned.failed, ...packed.failed, ...evaluated.failed,
			...styleClashes(prepared, styles, without(prepared.scenes, evaluated.failed).map(({ id }) => id))
		].sort((a, b) => (a.name < b.name ? -1 : 1));

		const themeFiles = await writeThemes(tmp, themes);

		const scenes: ManifestJson['scenes'] = {};
		for (const scene of prepared.scenes) {
			if (failedPins.some(({ name }) => name === scene.id)) continue;
			const out = collected.scenes.get(scene.id);
			if (out === undefined) {
				return new BuildRejected([new CompileFailed(Detail.of(`장면 청크를 찾지 못했다: ${scene.id}`), SceneName.of(scene.id))]);
			}
			const meta = metas.get(scene.id);
			if (meta === undefined) {
				return new BuildRejected([new CompileFailed(Detail.of(`장면 메타를 찾지 못했다: ${scene.id}`), SceneName.of(scene.id))]);
			}
			scenes[scene.id] = { js: out.js, css: out.css, preview: prepared.previews.get(scene.id) ?? null, meta };
		}
		// 사본의 원문도 넣는다. 최적화로 사라진 코드와 tokens.ts, 같은 이름의 글꼴도 구분한다.
		const files = prepared.snapshot.files;
		const inputsOf = (name: string) => pinnedInputs.get(name) ?? inputs.sources.get(name) ?? [];
		const lock = sourceDigest('lock', files.filter(({ path }) => path.root instanceof ContentPackage));
		const player = createHash('sha256').update(lock).update(collected.digests.get(collected.player.js) ?? '')
			.update(await readFile(join(tmp, PLAYER_HTML))).digest('hex');
		const manifest: ManifestJson = {
			id, player: collected.player, scenes, themes: themeFiles,
			sceneInputs: inputs.index, sceneRootGlobs: inputs.rootGlobs,
			signatures: {
				player, bake,
				scenes: Object.entries(scenes).map(([name, scene]) =>
					[name, sourceDigest(collected.digests.get(scene.js) ?? '', inputsOf(name))]),
				themes: themes.map(themeSignature)
			},
			...(current.pins.needed.length > 0 && { pins: pinKeys(current.pins.needed) }),
			...(failedPins.length > 0 && { failedPins }),
			...(samePins.length > 0 && { samePins })
		};
		const playerCode = collected.code.get(collected.player.js);
		const drawing = playerCode ? {
			player: createHash('sha256').update(lock).update(playerCode).update(await readFile(playerHtml)).digest('hex'),
			scenes: Object.entries(scenes).flatMap(([name, scene]): [string, string][] => {
				const code = collected.code.get(scene.js);
				return code ? [[name, sourceDigest(code, inputsOf(name))]] : [];
			})
		} : undefined;
		await writeFile(join(tmp, 'manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`);

		const dir = join(gens, id);
		try {
			await installGeneration(cacheDir, id, tmp);
		} catch (error) {
			// 파일 목록이나 뿌리 확인에 실패한 경우는 기존 캐시와의 경합이 아니다.
			if (!(error instanceof Error && 'code' in error && (error.code === 'ENOTEMPTY' || error.code === 'EEXIST'))) throw error;
			// 다른 빌드가 같은 세대를 먼저 만들었으면 그것을 쓴다
			const existing = await readManifest(dir);
			if (existing.state === 'ok') {
				if (existing.manifest.id !== id) return unreadable(dir, '다른 세대의 목록이다');
				return built(id, dir, existing.manifest);
			}
			// 읽기가 실패한 폴더는 멀쩡할 수 있다. 지우지 않고 이번 빌드를 거절한다
			if (existing.state === 'unreadable') return unreadable(dir, existing.error);
			// 목록이 없거나 꼴이 다른 세대 폴더(목록의 꼴이 다른 앞선 판이 만든 것, 쓰다 끊긴 것)는 내줄 수 없다. 새로 만든 것으로
			// 바꾼다. 그 사이 다른 빌드가 먼저 바꿨으면 그것을 쓴다
			await rm(dir, { recursive: true, force: true });
			try {
				await installGeneration(cacheDir, id, tmp);
			} catch {
				const raced = await readManifest(dir);
				if (raced.state !== 'ok' || raced.manifest.id !== id) throw error;
				return built(id, dir, raced.manifest);
			}
		}
		return built(id, dir, manifest, drawing);
	} finally {
		await rm(tmp, { recursive: true, force: true });
	}
}

/** Rolldown 이 진단 본문에만 적는 두 번째 파일명도 작업 폴더 기준일 수 있다. */
function snapshotScope(req: BuildRequestJson, dir: string, realDir: string): PathScopeJson {
	const roots = [dir, realDir].flatMap((base) => [...Object.values(snapshotRoots(base)), join(base, PINNED_DIR)]);
	return withSnapshotRoots(pathScopeOf(req), roots, process.cwd());
}

/**
 * 강제 종료로 남은 사본만 걷는다. PID 가 재사용됐거나 권한 등으로 확인하지 못하면 그대로 둔다.
 * 걷기는 빌드를 막지 않는다. 읽거나 지우지 못하면 적어 두고 다음 빌드에서 다시 걷는다.
 */
async function sweepSnapshots(cacheDir: string, log: BuildLog): Promise<void> {
	const entries = await readdir(cacheDir, { withFileTypes: true }).catch((error: unknown) => {
		log(`남은 입력 사본을 찾지 못했다. ${errorText(error)}\n`);
		return [];
	});
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const match = /^\.sources-([1-9]\d*)-.+$/.exec(entry.name);
		if (!match) continue;
		const pid = Number(match[1]);
		if (!Number.isSafeInteger(pid) || pid > 0x7fffffff) continue;
		try {
			process.kill(pid, 0);
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
				await rm(join(cacheDir, entry.name), { recursive: true, force: true }).catch((failure: unknown) => {
					log(`남은 입력 사본을 지우지 못했다. 다음 빌드에서 다시 지운다. ${errorText(failure)}\n`);
				});
			}
		}
	}
}

/**
 * 세대 빌드와 굽기가 같은 스냅샷 절차를 거친다. 캐시 적중과 거절을 포함해 매번 사본을 지운다.
 * 세대와 덱 굽기는 themeContract 로 장면 CSS 도 검사한다. 시험용 셸만 계약이 없다.
 */
async function withSources<T>(
	req: BuildRequestJson,
	listScenes: ListScenes,
	themeContract: ThemeContractJson | null,
	log: BuildLog,
	run: (prepared: Prepared, scope: PathScopeJson) => Promise<T>,
	skipped: SkippedJson[] = []
): Promise<T | Extract<BuildJson, { ok: false }>> {
	const hubRoot = await realOrSame(req.hubRoot);
	const contentRoot = await realOrSame(req.contentRoot);
	await mkdir(req.cacheDir, { recursive: true });
	await sweepSnapshots(req.cacheDir, log);
	const dir = await mkdtemp(join(req.cacheDir, `.sources-${process.pid}-`));
	try {
		const realDir = await realpath(dir);
		const paths = snapshotScope(req, dir, realDir);
		const snapshot = await captureSources(realDir, hubRoot, contentRoot, skipped).catch((error: unknown) => {
			const detail = Detail.of(`빌드 입력을 읽지 못했다. ${errorText(error)}`);
			return new BuildRejected([machineTrouble(error) ? new MachineFailure(detail) : new CompileFailed(detail)]);
		});
		if (snapshot instanceof BuildRejected) return rejectedBuild(snapshot, paths);
		if (snapshot instanceof ThemeOutsideRoot) return { ok: false, errors: rejectionsJson([snapshot], paths) };
		const prepared = await orRejected(() => prepare(hubRoot, contentRoot, snapshot, listScenes, themeContract, log, skipped, req));
		if (prepared instanceof BuildRejected) return rejectedBuild(prepared, paths);
		return await run(prepared, paths);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/**
 * 검사한 스냅샷으로 세대 키를 만들고 캐시를 찾는다. themeContract 는 배선이 넘기는 scene-kit 의 테마 계약이다(꼭 받는다).
 * 테마 정적 검사는 캐시를 찾기 전에 매번 스냅샷으로 다시 한다. 같은 입력이면 같은 결과이고, 세대 목록에는 싣지 않는다.
 * 걸린 테마는 세대에 넣지 않고 성공한 답의 themeErrors 로 알린다(빌드는 실패하지 않는다).
 * afterHash 는 시험에서만 주며, 빌더 요청에는 없다. 실패한 빌드는 세대 폴더를 남기지 않는다.
 */
export async function buildGeneration(
	req: BuildRequestJson,
	listScenes: ListScenes,
	themeContract: ThemeContractJson,
	log: BuildLog = stderrLog,
	afterHash?: () => Promise<void>
): Promise<BuildJson> {
	const skipped: SkippedJson[] = [];
	const reply = await withSources<BuildJson>(req, listScenes, themeContract, log, async (prepared, scope) => {
		const themes = checkThemes(prepared.themes, prepared.snapshot, themeContract);
		const { id, bake } = await buildIdentity(prepared);
		return withGenerationJob<BuildJson>(req.cacheDir, async () => {
			await afterHash?.();
			const dir = join(generationsDir(req.cacheDir), id);
			// 읽지 못한 폴더는 캐시로 쓰지 않고 빌드로 넘긴다. 빌드가 끝난 뒤 다시 읽어, 그때도 읽지 못하면 폴더를 둔 채 거절한다
			const cached = await readManifest(dir);
			if (cached.state === 'ok' && cached.manifest.id === id) return toBuildJson(built(id, dir, cached.manifest), scope, themes.themeErrors, prepared.snapshot.pins, themes.fontNoticeFolders);
			const result = await orRejected(() => writeGeneration(prepared, themes.passed, id, bake, req.cacheDir, log, themeContract, scope));
			return toBuildJson(result, scope, themes.themeErrors, prepared.snapshot.pins, themes.fontNoticeFolders);
		});
	}, skipped);
	return skipped.length ? { ...reply, skipped } : reply;
}

export type SingleFileJson =
	| { ok: true; js: string; css: string; leftovers: string[] }
	| { ok: false; errors: BuildErrorJson[] };

/** 덱을 열 때의 메타와 최종 묶음을 만드는 장면·테마를 한 스냅샷에 묶는다. 사본을 지우기 전에만 build 를 부른다. */
type BakeSources = {
	generationId: string;
	scenes: SceneMetaListJson;
	themes: ReturnType<typeof checkThemes>;
	metadata: (theme: PassedTheme) => ReturnType<typeof themeMetadata>;
	build: (input: SingleEntry, transitions: readonly string[]) => Promise<SingleFileJson>;
};

export async function withBakeSources<T>(
	req: BuildRequestJson,
	listScenes: ListScenes,
	themeContract: ThemeContractJson,
	run: (sources: BakeSources) => Promise<T>,
	/** 굽는 덱이 쓰는 묶은 장면. 다른 덱과 쓰지 않는 버전의 것은 꺼내지 않는다 */
	pinned: readonly string[] = []
): Promise<T | Extract<BuildJson, { ok: false }>> {
	return withSources(req, listScenes, themeContract, stderrLog, async (current, scope) => {
		const themes = checkThemes(current.themes, current.snapshot, themeContract);
		const { id } = await buildIdentity(current);
		const opened = await orRejected(async () => {
			const needed = current.pins.needed.filter((pin) => pinned.includes(pin.name));
			const { prepared } = await withPins(current, needed, themeContract, scope);
			const dir = join(dirname(prepared.snapshot.hub), META_DIR);
			const evaluated = await sceneMetas(prepared, req.cacheDir, stderrLog, dir, scope);
			return evaluated instanceof BuildRejected ? evaluated : { prepared, metas: evaluated.metas };
		});
		if (opened instanceof BuildRejected) return rejectedBuild(opened, scope);
		const { prepared, metas } = opened;
		return run({
			generationId: id,
			scenes: { scenes: [...metas.values()] },
			themes,
			metadata: (theme) => themeMetadata(theme, themeContract),
			build: (input, transitions) => bundleSingle({ ...req, ...input }, stderrLog, prepared, scope, {
				__PH_CUT__: transitions.includes('cut'),
				__PH_FADE__: transitions.includes('fade'),
				__PH_CONTINUE__: transitions.includes('continue'),
				__PH_PUSH__: transitions.includes('push'),
				__PH_ZOOM__: transitions.includes('zoom'),
				__PH_MORPH__: transitions.includes('morph'),
				// 모핑 배경과 이어 가기·모핑의 짝이 없을 때에도 교차를 쓴다.
				__PH_CROSS__: transitions.some((kind) => kind !== 'cut' && kind !== 'fade' && kind !== 'push' && kind !== 'zoom')
			})
		});
	});
}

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
	return withSources(req, listScenes, null, log, (prepared, scope) => bundleSingle(req, log, prepared, scope));
}

/** 요청한 장면만 스냅샷에서 골라 한 청크로 묶는다. */
async function bundleSingle(
	req: BuildRequestJson & SingleEntry,
	log: BuildLog,
	prepared: Prepared,
	scope: PathScopeJson,
	define?: Record<string, boolean>
): Promise<SingleFileJson> {
	const missing = req.sceneIds.filter((id) => !prepared.scenes.some((s) => s.id === id));
	if (missing.length > 0) {
		const unknown = missing.map((id) => new CatalogInvalid(Detail.of(`목록에 없는 장면이다: ${id}`)));
		return { ok: false, errors: rejectionsJson(unknown, scope) };
	}
	const vite = await import('vite');
	const rejected: Rejection[] = [];
	const [modules, styles] = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];
	const base = await viteConfig({ prepared, cacheDir: req.cacheDir, log, single: req, modules, styles }, rejected);
	let result: Awaited<ReturnType<typeof vite.build>>;
	try {
		result = await vite.build({
			...base,
			define,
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
		const why = rejected.length > 0 ? rejected : [compilerError(error, prepared.scenes)];
		return { ok: false, errors: rejectionsJson(why, scope) };
	}
	const clashes = styleClashes(prepared, styles, req.sceneIds);
	if (clashes.length > 0) {
		const why = clashes.map(({ name, message }) => new CompileFailed(Detail.of(message), SceneName.of(name)));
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

