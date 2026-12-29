import { createHash, randomUUID } from 'node:crypto';
import { constants, type BigIntStats, type Stats } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type * as Ts from 'typescript';
import { resolveLinkInside } from '../../platform/resolve-link.server.ts';
import { ForbiddenApi, SceneIdMismatch, ThemeOutsideRoot } from './build.model.ts';
import {
	ApiName,
	ContentPackage,
	ContentPackageFile,
	ContentScenes,
	ContentThemes,
	HubScenes,
	HubThemes,
	ImportSpec,
	SceneName,
	SourcePath,
	ThemeName,
	TrackedPath,
	type TrackedRoot
} from './generation.values.ts';
import type { SkippedJson, SourcePinJson } from './generation.wire.ts';
import { forbiddenModule } from './import-rule.decide.ts';

// 장면·테마 뿌리의 소스를 읽는다. 세대 id 를 계산하고, 장면 파일의 AST 에서 금지한 API 를 찾는다.
// typescript 와 svelte/compiler 는 쓸 때 불러온다. 서버가 이 슬라이스의 공개 면을 불러와도 이 둘을 싣지 않는다.

// ---------- 세대 id ----------

/** path 는 논리 경로, target 은 같은 뿌리에서 링크를 푼 경로다. */
export type TrackedFile = { path: TrackedPath; target?: string; bytes: Uint8Array };
/** 끊긴 장면 이름 링크도 캐시에서 같은 감시 경로를 찾도록, 실제 폴더 링크와 구별해 기록한다. */
type GenerationInput = TrackedFile | { path: TrackedPath; target: string; bytes: null; missing?: true };

const roleLabel = (root: TrackedRoot): string => {
	if (root instanceof HubScenes) return 'hub-scenes';
	if (root instanceof ContentScenes) return 'content-scenes';
	if (root instanceof HubThemes) return 'hub-themes';
	if (root instanceof ContentThemes) return 'content-themes';
	if (root instanceof ContentPackage) return 'content-package';
	const unreachable: never = root;
	return unreachable;
};

/**
 * 허브 판과 파일들을 합쳐 sha256 한 앞 16자. 파일마다 뿌리의 역할, 뿌리 기준의 논리 경로와 실제 경로, 길이, 바이트를 경로 차례로 넣는다.
 * 기기의 절대 경로는 넣지 않는다. 길이를 넣어 앞 파일의 끝이 뒤 파일로 옮겨 간 두 목록이 섞이지 않게 한다.
 */
export function generationId(hubVersion: string, files: readonly GenerationInput[]): string {
	return sourceDigest(hubVersion, files).slice(0, 16);
}

/** 세대 전체와 개별 장면, 잠금 파일에 대해 논리 경로·링크·내용을 묶는다. */
export function sourceDigest(hubVersion: string, files: readonly GenerationInput[]): string {
	const keyed = files.map((file) => ({
		key: `${roleLabel(file.path.root)}\0${file.path.path}\0${file.target ?? file.path.path}`,
		size: file.bytes === null ? (file.missing ? 'missing' : 'link') : file.bytes.length,
		bytes: file.bytes
	}));
	keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	const hash = createHash('sha256');
	hash.update(`hub\0${hubVersion}\0`);
	for (const file of keyed) {
		hash.update(`${file.key}\0${file.size}\0`);
		if (file.bytes !== null) hash.update(file.bytes);
	}
	return hash.digest('hex');
}

/** 두 장면이 쓴 파일이 이름과 내용까지 모두 같은가. 링크는 푼 자리로 견준다. 내용의 장면이 쓴 것만 같을 수 있다 */
export function sameSources(a: readonly TrackedFile[], b: readonly GenerationInput[] | undefined): boolean {
	const table = (files: readonly GenerationInput[]) =>
		new Map(files.map((file) => [`${roleLabel(file.path.root)}\0${(file.target ?? file.path.path).normalize('NFC')}`, file.bytes]));
	const [left, right] = [table(a), table(b ?? [])];
	return left.size > 0 && left.size === right.size && [...left].every(([key, bytes]) => {
		const other = right.get(key);
		return bytes !== null && other !== undefined && other !== null && Buffer.compare(bytes, other) === 0;
	});
}

/** 스냅샷의 두 패키지 뿌리, 실제 경로별 원문, 세대 해시에 넣을 논리 경로별 목록. */
export type SourceSnapshot = {
	hub: string;
	content: string;
	sources: ReadonlyMap<string, Buffer>;
	files: readonly GenerationInput[];
	/** Vite가 직접 열 수 있는 큰 자산은 컴파일할 때만 디스크에도 적는다. */
	materializeAssets(): Promise<void>;
	pins: SourcePinJson[];
};

/** 공개하는 세대 목록에는 사본의 경로나 모듈 이름을 쓰지 않는다. */
export const scenePathKey = (base: 'content' | 'hub-src', path: string): string =>
	createHash('sha256').update(base + '/' + path).digest('hex');

/** 감시와 원문 서명 모두 실제로 그 파일을 쓰는 진입점에 귀속한다. 폴더 교체와 링크도 감시한다. */
export function sceneInputs(snapshot: SourceSnapshot, modules: ReadonlyMap<string, Set<string>>) {
	const index: [string, string[]][] = [];
	const rootGlobs: Record<'hub-src' | 'content', string[]> = { 'hub-src': [], content: [] };
	const sources = new Map<string, GenerationInput[]>();
	const sceneIds = new Set<string>();
	for (const owners of modules.values()) for (const id of owners) sceneIds.add(id);
	for (const [base, root, kind] of [
		['hub-src', join(snapshot.hub, 'src', 'scenes'), HubScenes],
		['content', join(snapshot.content, 'scenes'), ContentScenes]
	] as const) {
		// 감시를 위해 상위 폴더에 모을 사용자와, 뿌리에서 새 파일을 찾는 장면을 구별한다.
		rootGlobs[base] = [...(modules.get(root) ?? [])].sort();
		const paths = new Map<string, Set<string>>();
		const add = (file: string, owners: Set<string>, includeRoot = true): void => {
			for (let path = file; (includeRoot && path === root) || path.startsWith(root + sep); path = dirname(path)) {
				const scenes = paths.get(path) ?? new Set<string>();
				for (const id of owners) scenes.add(id);
				paths.set(path, scenes);
			}
		};
		// 파일과 glob 의 기준 폴더. 일치하는 파일이 아직 하나도 없을 수 있다.
		for (const [file, owners] of modules) add(file, owners);
		// 장면 이름의 폴더 링크 아래에 진입 파일이 생기면 목록은 링크 이름으로 충돌을 찾지만
		// 감시는 실제 폴더 이름으로 알린다. 폴더만 연결해 그 안의 기존 파일은 사용자를 늘리지 않는다.
		// 끊긴 링크는 해당 경로만 기다린다. 뿌리의 무관한 새 파일까지 이 장면의 입력으로 잡지 않는다.
		for (const input of snapshot.files) {
			const { path } = input;
			if (path.root instanceof kind && input.bytes === null && sceneIds.has(path.path)) {
				add(join(root, input.target), new Set([path.path]), !input.missing);
			}
		}
		for (const input of snapshot.files) {
			const { path, target } = input;
			if (!(path.root instanceof kind)) continue;
			const real = join(root, target ?? path.path);
			const owners = paths.get(real);
			if (!owners) continue;
			if (target !== undefined && path.path !== target) {
				// 상위 폴더 링크는 사본 순회가 거기서 끝나더라도 대상 폴더의 사용자에게 알린다.
				add(join(root, path.path), owners, input.bytes !== null || !input.missing);
			} else if (input.bytes !== null) {
				for (const id of owners) {
					const files = sources.get(id) ?? [];
					files.push(input);
					sources.set(id, files);
				}
			}
		}
		for (const [file, owners] of paths) {
			// 더 가까운 하위 폴더의 항목이 있어도 위에서 시작한 재귀 glob 의 새 파일을 놓치지 않는다.
			if (!snapshot.sources.has(file)) {
				for (let dir = dirname(file); dir === root || dir.startsWith(root + sep); dir = dirname(dir)) {
					for (const id of modules.get(dir) ?? []) owners.add(id);
				}
			}
			const path = relative(dirname(root), file).split(sep).join('/');
			index.push([scenePathKey(base, path), [...owners].sort()]);
		}
	}
	return { index: index.sort(([a], [b]) => a.localeCompare(b)), sources, rootGlobs };
}

/** 없는 최상위 폴더나 패키지 파일만 빈 것으로 본다. 권한 오류는 그대로 알린다. */
async function optionalPath(path: string) {
	try {
		return await lstat(path);
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
}

/** 사본을 읽은 파일 자체의 판을 남긴다. 빌드가 끝났을 때 원본을 다시 열어 기준으로 삼으면 그 사이의 저장을 놓친다. */
export const sourceStamp = (file: BigIntStats): string =>
	[file.dev, file.ino, file.mode, file.size, file.mtimeNs, file.ctimeNs].join(':');

// 파일을 여는 동안 교체가 확인된 경우도 파일 시스템의 오래된 핸들과 같은 방식으로 처리한다.
const changedSource = (message: string) => Object.assign(new Error(message), { code: 'ESTALE' });

/** 폴더를 읽은 뒤 파일이 링크로 바뀌거나 다른 파일로 교체되면 그 입력으로는 빌드하지 않는다. 패키지 파일은 링크도 읽는다. */
export async function readSource(path: string, follow = false) {
	const handle = await open(path, constants.O_RDONLY | (follow ? 0 : constants.O_NOFOLLOW));
	try {
		const file = await handle.stat({ bigint: true });
		const current = follow ? file : await lstat(path, { bigint: true });
		if (!file.isFile() || current.dev !== file.dev || current.ino !== file.ino || (!follow && await realpath(path) !== path)) {
			throw changedSource('입력 파일을 읽는 동안 경로가 바뀌었다.');
		}
		const bytes = await handle.readFile();
		if (sourceStamp(file) !== sourceStamp(await handle.stat({ bigint: true }))) throw changedSource('읽는 동안 입력 파일이 달라졌다.');
		return { bytes, stamp: sourceStamp(file), digest: createHash('sha256').update(bytes).digest('hex') };
	} finally {
		await handle.close();
	}
}

// 메타·코드·CSS와 패키지 정보는 검사도 파일을 연다. 이 목록의 큰 자산만 쓰기를 미룬다.
const deferredAsset = (path: string, bytes: Buffer) =>
	bytes.length >= 256 * 1024 && /\.(?:png|jpe?g|gif|webp|avif|woff2?|ttf|otf|mp4|webm|mp3|wav|bin)$/i.test(path);

/** 뿌리와 대상을 OS가 모두 푼 뒤에만 상대 경로를 만든다. 사본에 없는 대상은 감시와 대조에서도 제외한다. */
export function sourceLinkTarget(base: 'hub-src' | 'content', top: 'scenes' | 'themes', root: string, real: string | null) {
	if (real === null) return null;
	const target = relative(root, real);
	if (isAbsolute(target) || target === '..' || target.startsWith(`..${sep}`) ||
		(sep === '/' && target.includes('\\')) || TrackedPath.parse(base, join(top, target)) === null) return null;
	return target;
}

/** 원본은 한 번만 읽는다. CSS 와 자산처럼 Vite 가 load 훅 밖에서 여는 파일에도 같은 바이트를 준다. */
async function captureTree(
	base: 'hub-src' | 'content',
	top: 'scenes' | 'themes',
	source: string,
	copy: string,
	sources: Map<string, Buffer>,
	files: GenerationInput[],
	pins: SourcePinJson[],
	skipped: SkippedJson[]
): Promise<ThemeOutsideRoot | null> {
	await mkdir(copy, { recursive: true });
	const info = await optionalPath(source);
	if (info === null) return null;
	const skip = (path: string, reason: string) => skipped.push({ root: base === 'hub-src' ? 'hub' : 'content', path, reason });
	if (info.isSymbolicLink()) {
		if (top === 'themes') return new ThemeOutsideRoot(ThemeName.of(top));
		skip('.', '장면 뿌리가 링크다.');
		return null;
	}
	const root = await realpath(source);

	/** 실제 폴더만 내려간다. 링크는 복사본 안의 실제 대상에 다시 연결하므로 원본으로 돌아가지 않는다. */
	async function copyDir(dir: string): Promise<ThemeOutsideRoot | null> {
		for (const item of await readdir(dir, { withFileTypes: true })) {
			const path = join(dir, item.name);
			const rel = relative(root, path);
			const tracked = TrackedPath.parse(base, join(top, rel));
			if (tracked === null) continue;
			// POSIX 에서 백슬래시는 이름의 글자지만, 세대 키와 감시는 경로 구분자로 읽는다. 다른 이름이 같은 키를 갖지 않게 막는다
			if (sep === '/' && item.name.includes('\\')) {
				if (top === 'scenes') {
					skip(rel, '이름에 백슬래시가 있다.');
					continue;
				}
				throw new Error(`이름에 백슬래시가 든 항목은 빌드 입력에 넣지 않는다: ${join(top, rel)}. 이름에서 백슬래시를 뺀다`);
			}
			const dest = join(copy, rel);
			const name = top + '/' + rel.split(sep).join('/');
			if (item.isSymbolicLink()) {
				// 장면은 중간 단계도 뿌리 안에서만 따라간다. 테마는 OS가 푼 최종 대상으로 판정한다.
				const link = top === 'scenes'
					? await resolveLinkInside(root, path).catch(() => ({ reason: '링크 대상을 읽을 수 없다.' }))
					: { path };
				const real = 'path' in link ? await realpath(link.path).catch(() => null) : null;
				const target = sourceLinkTarget(base, top, root, real);
				if (target === null) {
					if (top === 'scenes' && dir === root && 'missing' in link && typeof link.missing === 'string') {
						const missing = sourceLinkTarget(base, top, root, link.missing);
						if (missing) files.push({ path: tracked, target: missing.split(sep).join('/'), bytes: null, missing: true });
					}
					if (top === 'themes') return new ThemeOutsideRoot(ThemeName.of(rel.split(sep)[0] ?? top));
					skip(rel, 'reason' in link ? link.reason : '링크 대상이 빌드 입력에서 제외된다.');
					continue;
				}
				if (top === 'themes') {
					const resolved = await stat(join(root, target)).catch(() => null);
					if (!resolved || (item.name === 'theme.css' && !resolved.isFile())) {
						return new ThemeOutsideRoot(ThemeName.of(rel.split(sep)[0] ?? top));
					}
				}
				pins.push([base, name, 'link:' + target]);
				await symlink(relative(dirname(dest), join(copy, target)) || '.', dest);
			} else if (item.isDirectory()) {
				await mkdir(dest);
				const failure = await copyDir(path);
				if (failure) return failure;
			} else if (item.isFile()) {
				const { bytes, stamp, digest } = await readSource(path);
				pins.push([base, name, stamp, digest]);
				sources.set(dest, bytes);
				// 디렉터리 탐색과 링크 해석에는 항상 같은 파일명이 필요하다. 해시와 검사는 위에 고정한 바이트를 쓴다.
				await writeFile(dest, deferredAsset(dest, bytes) ? '' : bytes, { flag: 'wx', mode: 0o400 });
			}
		}
		return null;
	}
	return copyDir(root);
}

/** 링크는 순환을 끊기 전에 기록한다. 다른 가지가 같은 대상을 부르면 둘 다 키에 남긴다. */
async function walk(dir: string, visit: (file: string, real: string, info: Stats) => void, parents = new Set<string>()): Promise<void> {
	const parent = await realpath(dir);
	if (parents.has(parent)) return;
	const ancestors = new Set(parents).add(parent);
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const file = join(dir, entry.name);
		const real = await realpath(file);
		const info = await stat(real);
		if (entry.isSymbolicLink() || info.isFile()) visit(file, real, info);
		if (info.isDirectory()) await walk(file, visit, ancestors);
	}
}

/** 사본을 만드는 곳과 진단에서 경로를 떼는 곳이 같은 두 뿌리를 쓴다. */
export function snapshotRoots(dir: string) {
	return { hub: join(dir, 'hub'), content: join(dir, 'content') };
}

/** 빈 전용 폴더에 검사·컴파일 입력을 고정한다. 패키지 선언은 설치 해시에만, 잠금 파일은 세대 키에도 들어간다. */
export async function captureSources(dir: string, hubRoot: string, contentRoot: string, skipped: SkippedJson[]): Promise<SourceSnapshot | ThemeOutsideRoot> {
	const { hub, content } = snapshotRoots(dir);
	const sources = new Map<string, Buffer>();
	const files: GenerationInput[] = [];
	const eager = new Set<string>();
	const pins: SourcePinJson[] = [];
	for (const [base, source, copy] of [
		['hub-src', join(hubRoot, 'src'), join(hub, 'src')],
		['content', contentRoot, content]
	] as const) {
		for (const top of ['scenes', 'themes'] as const) {
			const root = join(copy, top);
			const failure = await captureTree(base, top, join(source, top), root, sources, files, pins, skipped);
			if (failure) return failure;
			await walk(root, (file, real, info) => {
				const path = TrackedPath.parse(base, relative(copy, file));
				const bytes = info.isDirectory() ? null : sources.get(real);
				if (path === null || bytes === undefined) throw new Error('스냅샷에 없는 파일이다.');
				// scene.ts나 preview.json 같은 이름이 큰 자산을 가리켜도 검사에서 원문을 읽어야 한다.
				if (file !== real && bytes && !deferredAsset(file, bytes)) eager.add(real);
				files.push({ path, target: relative(root, real).split(sep).join('/'), bytes });
			});
		}
	}
	for (const input of ContentPackageFile.WATCHED) {
		const path = TrackedPath.parse('content', input.name);
		const source = join(contentRoot, input.name);
		if (path === null || !(await optionalPath(source))) continue;
		const { bytes, stamp, digest } = await readSource(source, true);
		pins.push(['content', input.name, stamp, digest]);
		await writeFile(join(content, input.name), bytes, { flag: 'wx', mode: 0o400 });
		if (ContentPackageFile.GENERATION_INPUTS.includes(input)) files.push({ path, bytes });
	}
	// CSS 의 패키지 해석도 기존 설치를 보고, 링크를 푼 결과는 resolve-plugin 에서 다시 판정한다.
	await symlink(join(hubRoot, 'node_modules'), join(hub, 'node_modules'));
	await symlink(join(contentRoot, 'node_modules'), join(content, 'node_modules'));
	const pending = new Map<string, Buffer>();
	const materialize = async (path: string, bytes: Buffer) => {
		const current = await lstat(path);
		if (!current.isFile() || current.size !== 0 || current.nlink !== 1 || await realpath(path) !== path) {
			throw new Error('컴파일할 자산의 사본 경로가 바뀌었다.');
		}
		// 읽기 전용 빈 파일을 교체한다. 원본 경로를 다시 읽거나 원본과 하드 링크를 맺지 않는다.
		const tmp = join(dir, randomUUID());
		await writeFile(tmp, bytes, { flag: 'wx', mode: 0o400 });
		await rename(tmp, path);
	};
	for (const [path, bytes] of sources) {
		if (!deferredAsset(path, bytes)) continue;
		if (eager.has(path)) await materialize(path, bytes);
		else pending.set(path, bytes);
	}
	return {
		hub, content, sources, files, pins,
		async materializeAssets() {
			for (const [path, bytes] of pending) {
				await materialize(path, bytes);
				pending.delete(path);
			}
		}
	};
}

// ---------- 금지한 시계·난수 API, 파일을 import 밖에서 읽는 API ----------

// 이름으로 막는 전역 함수. 한 번 부르는 rAF 와 루프를 가를 수 없어 이름을 막는다(scene-kit 의 nextFrame 을 쓴다).
// eval 은 글을 코드로 돌려 이 검사가 보지 못하는 코드를 만든다
const FORBIDDEN_GLOBALS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'eval']);
// 객체.이름 으로 막는 것. window.Math 처럼 거쳐 부르는 것도 마지막 이름으로 본다
const CLOCK_MEMBERS = new Map([
	['Date', new Set(['now'])],
	['performance', new Set(['now'])],
	['Math', new Set(['random'])]
]);
// 전역 객체. 계산한 이름으로 읽으면(globalThis[k], Reflect.get(window, k)) 무엇을 읽는지 알 수 없다
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);
// 별칭을 배우는 객체. 시계·난수 객체, 만들거나 부르면 막는 Date·Function, 이름으로 읽는 Reflect, 전역 객체
const ALIASABLE = new Set([...CLOCK_MEMBERS.keys(), 'Function', 'Reflect', ...GLOBAL_OBJECTS]);
// import.meta.url 은 자산을 바로 읽을 수 있고, 워커의 import 는 별도 빌드로 넘어간다.
const IMPORT_META_URL = 'import.meta.url';
const WORKER_CLASSES = new Set(['Worker', 'SharedWorker']);
// 문자열이 아닌 이름으로 부른 import(). 무엇을 묶는지 빌드가 따라가지 못한다(템플릿 글은 Vite 가 glob 으로 펴서 따라간다)
const COMPUTED_IMPORT = 'import()';

/**
 * 원문과 glob 확장 뒤의 모듈 id 에서 같은 워커 쿼리를 찾는다. 없으면 null.
 * Vite 의 workerOrSharedWorkerRE 는 ? 와 & 뒤를 모두 보고, glob 의 객체 쿼리는 worker=true 꼴로도 온다.
 */
export const workerQuery = (spec: string): string | null => {
	const at = spec.search(/[?&]/);
	if (at === -1) return null;
	const params = new URLSearchParams(spec.slice(at + 1).replace(/[?#]/g, '&'));
	if (params.has('sharedworker')) return '?sharedworker';
	if (params.has('worker')) return params.has('url') ? '?worker&url' : '?worker';
	return null;
};

const moduleApis = (name: string): string[] => {
	const worker = workerQuery(name);
	const forbidden = forbiddenModule(ImportSpec.of(name));
	return [...(forbidden === null ? [] : [forbidden.text]), ...(worker === null ? [] : [worker])];
};

/** 검사하는 코드 파일. Vite 가 JS 로 묶는 확장자 모두와 Svelte 다. 묶이는 장면 파일은 모두 이 검사를 거친다 */
export const CODE_FILE = /\.(?:[cm]?[jt]sx?|svelte)$/;

// 이름 → 그 이름이 가리킬 수 있는 객체들(const M = Math). 이름의 범위는 가리지 않는다: 같은 이름이면 막는 쪽으로 본다.
// 한 이름에 여러 객체가 들어오면(let m = Math; m = performance) 모두 담는다
type Aliases = Map<string, Set<string>>;

/** 이름이 가리킬 수 있는 객체. 별칭이 배운 것과, 이름 그 자체가 객체면 그것 */
const objectsOf = (aliases: Aliases, name: string | null): Set<string> => {
	if (name === null) return new Set();
	const out = new Set(aliases.get(name));
	if (ALIASABLE.has(name)) out.add(name);
	return out;
};

const memberApis = (objects: ReadonlySet<string>, member: string | null): string[] =>
	member === null ? [] : [...objects].filter((object) => CLOCK_MEMBERS.get(object)?.has(member) === true).map((object) => `${object}.${member}`);

/** 계산한 이름으로 읽으면 무엇을 읽는지 알 수 없는 객체(전역 객체, 시계·난수 객체) 하나. 없으면 null */
const opaqueObject = (objects: ReadonlySet<string>): string | null =>
	[...objects].find((object) => GLOBAL_OBJECTS.has(object) || CLOCK_MEMBERS.has(object)) ?? null;

/** 만들거나 부른 객체가 막는 것이면 그 이름. Date 는 인자 없이(또는 펼친 인자로) 만들 때와 함수로 부를 때 지금 시각을 준다 */
const constructedApis = (objects: ReadonlySet<string>, called: boolean, fixedArguments: boolean): string[] => [
	...(objects.has('Date') && called ? ['Date()'] : []),
	...(objects.has('Date') && !called && !fixedArguments ? ['new Date'] : []),
	...(objects.has('Function') ? ['Function'] : [])
];

// 별칭은 별칭의 별칭(const N = M)까지 따라가도록 바뀌지 않을 때까지 다시 모은다. 배운 것은 줄지 않고 이름과 객체의 짝은 유한하므로 끝난다.
// 차례를 거꾸로 적은 고리(const a2 = a1 이 const a1 = Date 보다 앞)는 한 번 훑을 때 하나씩 배우므로, 훑는 횟수에 한도를 두지 않는다
const learnAliases = (learn: (aliases: Aliases) => boolean): Aliases => {
	const aliases: Aliases = new Map();
	while (learn(aliases));
	return aliases;
};

const addAlias = (aliases: Aliases, alias: string, objects: ReadonlySet<string>): boolean => {
	const known = aliases.get(alias) ?? new Set<string>();
	const before = known.size;
	for (const object of objects) known.add(object);
	if (known.size === before) return false;
	aliases.set(alias, known);
	return true;
};

export const scriptKind = (ts: typeof Ts, file: string): Ts.ScriptKind => {
	if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
	if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
	if (/\.[cm]?ts$/.test(file)) return ts.ScriptKind.TS;
	return ts.ScriptKind.JS;
};

// TypeScript·JavaScript 파일. 별칭(const raf = window.requestAnimationFrame)도 이름이 나타나는 자리에서 잡힌다.
const scanTs = (ts: typeof Ts, text: string, file: string): string[] => {
	const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
	const found: string[] = [];
	const unwrap = (node: Ts.Node): Ts.Node =>
		ts.isParenthesizedExpression(node) ||
		ts.isAsExpression(node) ||
		ts.isNonNullExpression(node) ||
		ts.isSatisfiesExpression(node) ||
		ts.isTypeAssertionExpression(node)
			? unwrap(node.expression)
			: node;
	const lastName = (raw: Ts.Node): string | null => {
		const node = unwrap(raw);
		if (ts.isIdentifier(node)) return node.text;
		if (ts.isPropertyAccessExpression(node)) return node.name.text;
		if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
			return node.argumentExpression.text;
		}
		return null;
	};
	/** 값을 받는 이름과 그 값(변수, 매개변수와 구조 분해의 기본값). 구조 분해는 열쇠를 이름에 이은 것이다 */
	const bindings = (node: Ts.Node): { name: Ts.BindingName; value: Ts.Expression }[] => {
		if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer !== undefined) {
			return [{ name: node.name, value: node.initializer }];
		}
		return [];
	};
	// const M = Math, M = Math, const { Math: M } = window, function f(M = Math), const { a = Math } = x
	const aliases = learnAliases((known) => {
		let changed = false;
		const visit = (node: Ts.Node): void => {
			for (const { name, value } of bindings(node)) {
				if (ts.isIdentifier(name)) changed = addAlias(known, name.text, objectsOf(known, lastName(value))) || changed;
			}
			if (ts.isBindingElement(node) && ts.isIdentifier(node.name) && ts.isObjectBindingPattern(node.parent)) {
				const key = node.propertyName ?? node.name;
				if (ts.isIdentifier(key)) changed = addAlias(known, node.name.text, objectsOf(known, key.text)) || changed;
			}
			if (
				ts.isBinaryExpression(node) &&
				node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				ts.isIdentifier(node.left)
			) {
				changed = addAlias(known, node.left.text, objectsOf(known, lastName(node.right))) || changed;
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
		return changed;
	});
	const objectsAt = (node: Ts.Node): Set<string> => objectsOf(aliases, lastName(node));
	const isImportMeta = (raw: Ts.Node): boolean => {
		const node = unwrap(raw);
		return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === 'meta';
	};
	// 객체 리터럴의 열쇠와 클래스·타입의 멤버 이름은 부르는 것이 아니다
	const isDeclaredName = (node: Ts.Identifier): boolean => {
		const parent = node.parent;
		return (
			(ts.isPropertyAssignment(parent) ||
				ts.isMethodDeclaration(parent) ||
				ts.isPropertyDeclaration(parent) ||
				ts.isPropertySignature(parent) ||
				ts.isMethodSignature(parent) ||
				ts.isGetAccessorDeclaration(parent) ||
				ts.isSetAccessorDeclaration(parent)) &&
			parent.name === node
		);
	};
	/** 객체에서 이름 하나를 읽는 자리(obj.x, obj['x'], 구조 분해의 열쇠, Reflect.get(obj, 'x')) */
	const readMember = (objects: ReadonlySet<string>, member: string, meta: boolean): void => {
		if (FORBIDDEN_GLOBALS.has(member)) found.push(member);
		found.push(...memberApis(objects, member));
		if (meta && member === 'url') found.push(IMPORT_META_URL);
	};
	/** 구조 분해 { now, random: r } = 값. 열쇠마다 그 값에서 읽는 것이다 */
	const readPattern = (keys: readonly string[], value: Ts.Expression): void => {
		const objects = objectsAt(value);
		const meta = isImportMeta(value);
		for (const key of keys) readMember(objects, key, meta);
	};
	/** 인자가 정해진 차례(펼침 없이 하나 이상)인가. new Date(0) 은 정해진 시각이다 */
	const fixedArguments = (args: readonly Ts.Expression[] | undefined): boolean =>
		args !== undefined && args.length > 0 && !args.some((arg) => ts.isSpreadElement(arg));
	/** Reflect.get(대상, 이름), Reflect.construct(대상, [인자]) */
	const reflectCall = (call: Ts.CallExpression): void => {
		const callee = unwrap(call.expression);
		if (!(ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))) return;
		if (!objectsAt(callee.expression).has('Reflect')) return;
		const [target, second] = call.arguments;
		if (target === undefined) return;
		const objects = objectsAt(target);
		const method = lastName(callee);
		if (method === 'get' && second !== undefined && ts.isStringLiteralLike(second)) readMember(objects, second.text, isImportMeta(target));
		else if (method === 'get' && opaqueObject(objects) !== null) found.push('Reflect.get');
		if (method === 'construct') {
			const args = second !== undefined && ts.isArrayLiteralExpression(second) ? [...second.elements] : undefined;
			found.push(...constructedApis(objects, false, fixedArguments(args)));
		}
	};
	const visit = (node: Ts.Node): void => {
		if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text) && !isDeclaredName(node)) found.push(node.text);
		if (ts.isPropertyAccessExpression(node)) {
			found.push(...memberApis(objectsAt(node.expression), node.name.text));
			if (node.name.text === 'url' && isImportMeta(node.expression)) found.push(IMPORT_META_URL);
		}
		if (ts.isElementAccessExpression(node)) {
			const objects = objectsAt(node.expression);
			if (ts.isStringLiteralLike(node.argumentExpression)) readMember(objects, node.argumentExpression.text, isImportMeta(node.expression));
			else {
				// 계산한 이름으로 전역·시계 객체를 읽으면 무엇을 읽는지 알 수 없다
				const opaque = opaqueObject(objects);
				if (opaque !== null) found.push(`${opaque}[…]`);
			}
		}
		// const { now } = Date, function f({ now } = Date), const { random: r } = window.Math, const { url } = import.meta
		for (const { name, value } of bindings(node)) {
			if (!ts.isObjectBindingPattern(name)) continue;
			const keys = name.elements.flatMap((element) => {
				const key = element.propertyName ?? element.name;
				return ts.isIdentifier(key) || ts.isStringLiteralLike(key) ? [key.text] : [];
			});
			readPattern(keys, value);
		}
		// ({ now } = Date)
		if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
			const left = unwrap(node.left);
			if (ts.isObjectLiteralExpression(left)) {
				const keys = left.properties.flatMap((property) =>
					(ts.isShorthandPropertyAssignment(property) || ts.isPropertyAssignment(property)) &&
					(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))
						? [property.name.text]
						: []
				);
				readPattern(keys, node.right);
			}
		}
		if (ts.isNewExpression(node)) {
			const name = lastName(node.expression);
			if (name !== null && WORKER_CLASSES.has(name)) found.push(`new ${name}`);
			found.push(...constructedApis(objectsAt(node.expression), false, fixedArguments(node.arguments)));
		}
		if (ts.isCallExpression(node) && node.expression.kind !== ts.SyntaxKind.ImportKeyword) {
			found.push(...constructedApis(objectsAt(node.expression), true, true));
			reflectCall(node);
		}
		const dynamic = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
		// 템플릿 글은 Vite 가 glob 으로 펴서 하나하나 판정한다
		if (dynamic !== undefined && !ts.isStringLiteralLike(dynamic) && !ts.isTemplateExpression(dynamic)) found.push(COMPUTED_IMPORT);
		const moduleName =
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier !== undefined &&
			ts.isStringLiteral(node.moduleSpecifier)
				? node.moduleSpecifier.text
				: dynamic !== undefined && ts.isStringLiteralLike(dynamic)
					? dynamic.text
					: null;
		if (moduleName !== null) found.push(...moduleApis(moduleName));
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
};

// Svelte 파일. 두 스크립트와 템플릿의 식을 모두 본다. svelte/compiler 의 AST 는 ESTree 꼴이다.
type EsNode = { type: string; [key: string]: unknown };

export const isEsNode = (value: unknown): value is EsNode =>
	typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

const ES_WRAPPERS = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'ChainExpression']);

const esUnwrap = (node: unknown): unknown =>
	isEsNode(node) && ES_WRAPPERS.has(node.type) ? esUnwrap(node.expression) : node;

const esString = (node: unknown): string | null =>
	isEsNode(node) && node.type === 'Literal' && typeof node.value === 'string' ? node.value : null;

const isEsImportMeta = (raw: unknown): boolean => {
	const node = esUnwrap(raw);
	return (
		isEsNode(node) &&
		node.type === 'MetaProperty' &&
		isEsNode(node.meta) &&
		node.meta.name === 'import' &&
		isEsNode(node.property) &&
		node.property.name === 'meta'
	);
};

const esName = (raw: unknown): string | null => {
	const node = esUnwrap(raw);
	if (!isEsNode(node)) return null;
	if (node.type === 'Identifier' && typeof node.name === 'string') return node.name;
	if (node.type === 'MemberExpression') return node.computed === true ? esString(node.property) : esName(node.property);
	return null;
};

// AST 의 모든 마디를 한 번씩
export const eachEsNode = (root: unknown, visit: (node: EsNode) => void): void => {
	const seen = new Set<unknown>();
	const go = (value: unknown): void => {
		if (typeof value !== 'object' || value === null || seen.has(value)) return;
		seen.add(value);
		if (Array.isArray(value)) {
			for (const item of value) go(item);
			return;
		}
		if (isEsNode(value)) visit(value);
		for (const child of Object.values(value)) go(child);
	};
	go(root);
};

/** 열쇠 자리의 이름: 이름 그대로나 문자열 */
const esKey = (node: unknown): string | null => esName(node) ?? esString(node);

/** 값을 받는 자리와 그 값: 변수, 기본값(매개변수와 구조 분해의 a = Math), 대입 */
const esBinding = (node: EsNode): { target: unknown; value: unknown } | null => {
	if (node.type === 'VariableDeclarator' && node.init !== undefined && node.init !== null) return { target: node.id, value: node.init };
	if (node.type === 'AssignmentPattern') return { target: node.left, value: node.right };
	if (node.type === 'AssignmentExpression' && node.operator === '=') return { target: node.left, value: node.right };
	return null;
};

/** 구조 분해 꼴의 열쇠와 그 열쇠를 받는 이름({ random: r = 0 } 의 random 과 r) */
const esPatternEntries = (pattern: unknown): { key: string; name: string | null }[] => {
	if (!isEsNode(pattern) || pattern.type !== 'ObjectPattern' || !Array.isArray(pattern.properties)) return [];
	return pattern.properties.flatMap((property: unknown) => {
		if (!isEsNode(property) || property.type !== 'Property') return [];
		const key = property.computed === true ? esString(property.key) : esKey(property.key);
		if (key === null) return [];
		const value = isEsNode(property.value) && property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
		const name = isEsNode(value) && value.type === 'Identifier' ? esName(value) : null;
		return [{ key, name }];
	});
};

/** 인자가 정해진 차례(펼침 없이 하나 이상)인가 */
const esFixedArguments = (args: unknown): boolean =>
	Array.isArray(args) && args.length > 0 && !args.some((arg: unknown) => isEsNode(arg) && arg.type === 'SpreadElement');

/** Svelte 의 움직임 지시자(transition:·in:·out:·animate:)를 적힌 꼴로 */
const esDirective = (node: EsNode): string | null => {
	if (typeof node.name !== 'string') return null;
	if (node.type === 'AnimateDirective') return `animate:${node.name}`;
	if (node.type !== 'TransitionDirective') return null;
	if (node.intro === true && node.outro === true) return `transition:${node.name}`;
	return node.intro === true ? `in:${node.name}` : `out:${node.name}`;
};

const scanSvelteAst = (root: unknown): string[] => {
	const found: string[] = [];
	const aliases = learnAliases((known) => {
		let changed = false;
		eachEsNode(root, (node) => {
			const binding = esBinding(node);
			if (binding === null) return;
			if (isEsNode(binding.target) && binding.target.type === 'Identifier') {
				const name = esName(binding.target);
				if (name !== null) changed = addAlias(known, name, objectsOf(known, esName(binding.value))) || changed;
			}
			// const { Math: M } = window
			for (const { key, name } of esPatternEntries(binding.target)) {
				if (name !== null) changed = addAlias(known, name, objectsOf(known, key)) || changed;
			}
		});
		return changed;
	});
	const objectsAt = (node: unknown): Set<string> => objectsOf(aliases, esName(node));
	/** 객체에서 이름 하나를 읽는 자리(obj.x, obj['x'], 구조 분해의 열쇠, Reflect.get(obj, 'x')) */
	const readMember = (objects: ReadonlySet<string>, member: string, meta: boolean): void => {
		if (FORBIDDEN_GLOBALS.has(member)) found.push(member);
		found.push(...memberApis(objects, member));
		if (meta && member === 'url') found.push(IMPORT_META_URL);
	};
	/** Reflect.get(대상, 이름), Reflect.construct(대상, [인자]) */
	const reflectCall = (call: EsNode): void => {
		const callee = esUnwrap(call.callee);
		if (!isEsNode(callee) || callee.type !== 'MemberExpression' || !objectsAt(callee.object).has('Reflect')) return;
		const [target, second]: unknown[] = Array.isArray(call.arguments) ? call.arguments : [];
		if (target === undefined) return;
		const objects = objectsAt(target);
		const method = esName(callee);
		const key = esString(second);
		if (method === 'get' && key !== null) readMember(objects, key, isEsImportMeta(target));
		else if (method === 'get' && opaqueObject(objects) !== null) found.push('Reflect.get');
		if (method === 'construct') {
			const args = isEsNode(second) && second.type === 'ArrayExpression' ? second.elements : undefined;
			found.push(...constructedApis(objects, false, esFixedArguments(args)));
		}
	};

	const seen = new Set<unknown>();
	const visit = (value: unknown, parent: EsNode | null, grand: EsNode | null, key: string): void => {
		if (typeof value !== 'object' || value === null || seen.has(value)) return;
		seen.add(value);
		if (Array.isArray(value)) {
			for (const item of value) visit(item, parent, grand, key);
			return;
		}
		if (!isEsNode(value)) {
			for (const [k, v] of Object.entries(value)) visit(v, parent, grand, k);
			return;
		}
		const node = value;
		if (node.type === 'Identifier' && typeof node.name === 'string' && FORBIDDEN_GLOBALS.has(node.name)) {
			// 객체 리터럴의 열쇠, 클래스 멤버와 타입 멤버의 이름은 부르는 것이 아니다. 구조 분해({ setTimeout: t } = window)는 읽는 것이다
			const objectKey =
				parent?.type === 'Property' && key === 'key' && parent.computed !== true && grand?.type === 'ObjectExpression';
			const memberName =
				(parent?.type === 'MethodDefinition' ||
					parent?.type === 'PropertyDefinition' ||
					parent?.type === 'TSPropertySignature' ||
					parent?.type === 'TSMethodSignature') &&
				key === 'key';
			if (!objectKey && !memberName) found.push(node.name);
		}
		if (node.type === 'MemberExpression') {
			const objects = objectsAt(node.object);
			const meta = isEsImportMeta(node.object);
			if (node.computed !== true) {
				const member = esName(node.property);
				if (member !== null) {
					found.push(...memberApis(objects, member));
					if (member === 'url' && meta) found.push(IMPORT_META_URL);
				}
			} else {
				const member = esString(node.property);
				if (member !== null) readMember(objects, member, meta);
				else {
					// 계산한 이름으로 전역·시계 객체를 읽으면 무엇을 읽는지 알 수 없다
					const opaque = opaqueObject(objects);
					if (opaque !== null) found.push(`${opaque}[…]`);
				}
			}
		}
		// const { now } = Date, function f({ now } = Date), ({ now } = Date), const { url } = import.meta
		const binding = esBinding(node);
		if (binding !== null) {
			const objects = objectsAt(binding.value);
			const meta = isEsImportMeta(binding.value);
			for (const { key } of esPatternEntries(binding.target)) readMember(objects, key, meta);
		}
		if (node.type === 'NewExpression') {
			const name = esName(node.callee);
			if (name !== null && WORKER_CLASSES.has(name)) found.push(`new ${name}`);
			found.push(...constructedApis(objectsAt(node.callee), false, esFixedArguments(node.arguments)));
		}
		if (node.type === 'CallExpression') {
			found.push(...constructedApis(objectsAt(node.callee), true, true));
			reflectCall(node);
		}
		const directive = esDirective(node);
		if (directive !== null) found.push(directive);
		// 템플릿 글은 Vite 가 glob 으로 펴서 하나하나 판정한다
		if (node.type === 'ImportExpression' && esString(node.source) === null && !(isEsNode(node.source) && node.source.type === 'TemplateLiteral')) {
			found.push(COMPUTED_IMPORT);
		}
		const moduleName =
			node.type === 'ImportDeclaration' ||
			node.type === 'ExportNamedDeclaration' ||
			node.type === 'ExportAllDeclaration' ||
			node.type === 'ImportExpression'
				? esString(node.source)
				: null;
		if (moduleName !== null) found.push(...moduleApis(moduleName));
		for (const [k, v] of Object.entries(node)) visit(v, node, parent, k);
	};
	visit(root, null, null, '');
	return found;
};

type Compilers = { ts: typeof Ts; parse: (typeof import('svelte/compiler'))['parse'] };
let compilers: Promise<Compilers> | null = null;

// 쓸 때 한 번 불러온다
export const loadCompilers = (): Promise<Compilers> => {
	compilers ??= (async () => ({
		ts: (await import('typescript')).default,
		parse: (await import('svelte/compiler')).parse
	}))();
	return compilers;
};

type DynamicPath = { pattern: string; base: string };

/** Vite 가 glob 으로 펼치기 전의 JS 에서 동적 import 의 경로 패턴과 기준 폴더를 얻는다. */
export async function dynamicPaths(code: string): Promise<DynamicPath[]> {
	const { ts } = await loadCompilers();
	const paths: DynamicPath[] = [];
	const visit = (node: Ts.Node): void => {
		if (ts.isCallExpression(node)) {
			const arg = node.arguments[0];
			if (arg && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isTemplateExpression(arg)) {
				paths.push({ pattern: arg.head.text + arg.templateSpans.map((part) => '*' + part.literal.text).join(''), base: '.' });
			}
			const call = node.expression;
			if (arg && ts.isPropertyAccessExpression(call) && call.name.text === 'glob' &&
				ts.isMetaProperty(call.expression) && call.expression.keywordToken === ts.SyntaxKind.ImportKeyword) {
				const options = node.arguments[1];
				let base = '.';
				if (options && ts.isObjectLiteralExpression(options)) {
					for (const prop of options.properties) {
						if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) &&
							prop.name.text === 'base' && ts.isStringLiteralLike(prop.initializer)) base = prop.initializer.text;
					}
				}
				for (const expr of ts.isArrayLiteralExpression(arg) ? arg.elements : [arg]) {
					if (ts.isStringLiteralLike(expr)) paths.push({ pattern: expr.text, base });
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(ts.createSourceFile('module.js', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS));
	return paths;
}

/** 코드 파일 하나에서 찾은 금지 API 의 이름(겹침 없이). Svelte 파일을 읽지 못하면 그 까닭이다. */
export type FileScan = { apis: string[] } | { unreadable: string };

export async function scanCodeFile(file: string, text: string): Promise<FileScan> {
	const { ts, parse } = await loadCompilers();
	let found: string[];
	if (file.endsWith('.svelte')) {
		let ast: unknown;
		try {
			ast = parse(text, { modern: true, filename: file });
		} catch (error) {
			return { unreadable: error instanceof Error ? error.message : String(error) };
		}
		found = scanSvelteAst(ast);
	} else {
		found = scanTs(ts, text, file);
	}
	return { apis: [...new Set(found)] };
}

/** 공통 폴더나 여러 장면의 별칭으로 겹치는 파일은 어느 한 장면의 오류로 단정하지 않는다. */
export function sceneOfFile(scenes: readonly { id: string; dir: string }[], file: string): SceneName | undefined {
	const owners = scenes.filter((scene) => file.startsWith(scene.dir + sep));
	const owner = owners[0];
	return owners.length === 1 && owner ? SceneName.of(owner.id) : undefined;
}

/** 목록에 든 장면 폴더만 미리 검사한다. 나머지 파일은 실제 import 때 resolve-plugin 이 검사한다. */
export async function findForbiddenApis(
	scenes: readonly { id: string; dir: string }[],
	sources: ReadonlyMap<string, Buffer>
): Promise<{ rejections: ForbiddenApi[]; unreadable: { scene: string; text: string }[] }> {
	const rejections: ForbiddenApi[] = [];
	const unreadable: { scene: string; text: string }[] = [];
	for (const scene of scenes) {
		for (const [file, bytes] of sources) {
			if (!file.startsWith(scene.dir + sep) || !CODE_FILE.test(file)) continue;
			const scanned = await scanCodeFile(file, bytes.toString('utf8'));
			if ('unreadable' in scanned) {
				unreadable.push({ scene: scene.id, text: `${file}: ${scanned.unreadable}` });
				continue;
			}
			for (const api of scanned.apis) {
				rejections.push(new ForbiddenApi(SceneName.of(scene.id), SourcePath.of(file), ApiName.of(api)));
			}
		}
	}
	return { rejections, unreadable };
}

// ---------- scene.ts 의 id ----------

/** 기본 내보내기를 같은 파일의 상수까지 따라간다. 재수출, 변하는 값, 순환 참조는 확정할 수 없다. */
export function exportedScene(ts: typeof Ts, sf: Ts.SourceFile): Ts.ObjectLiteralExpression | null {
	const declarations = new Map<string, Ts.Expression>();
	const factories = new Set<string>();
	const exports: Ts.Expression[] = [];
	for (const statement of sf.statements) {
		if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) &&
			statement.moduleSpecifier.text === '@presentation-hub/scene-kit' && !statement.importClause?.isTypeOnly) {
			const bindings = statement.importClause?.namedBindings;
			if (bindings && ts.isNamedImports(bindings)) {
				for (const item of bindings.elements) {
					if (!item.isTypeOnly && (item.propertyName ?? item.name).text === 'defineScene') factories.add(item.name.text);
				}
			}
		}
		if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
			for (const item of statement.declarationList.declarations) {
				if (ts.isIdentifier(item.name) && item.initializer) declarations.set(item.name.text, item.initializer);
			}
		}
		if (ts.isExportAssignment(statement) && !statement.isExportEquals) exports.push(statement.expression);
		if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && !statement.isTypeOnly &&
			statement.exportClause && ts.isNamedExports(statement.exportClause)) {
			for (const item of statement.exportClause.elements) {
				const local = item.propertyName ?? item.name;
				if (!item.isTypeOnly && item.name.text === 'default' && ts.isIdentifier(local)) exports.push(local);
			}
		}
	}

	let expression = exports.length === 1 ? exports[0] : undefined;
	while (expression) {
		if (ts.isIdentifier(expression)) {
			const name = expression.text;
			expression = declarations.get(name);
			declarations.delete(name);
		} else if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
			ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression)) {
			expression = expression.expression;
		} else if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) &&
			factories.has(expression.expression.text) && expression.arguments.length === 1) {
			const arg = expression.arguments[0];
			return arg && ts.isObjectLiteralExpression(arg) ? arg : null;
		} else return null;
	}
	return null;
}

/** 마지막으로 id 를 정하는 속성만 유효하다. 그 뒤의 펼침이나 계산한 이름이 값을 덮을 수 있으면 거절한다. */
export const declaredId = (ts: typeof Ts, text: string): string | null => {
	const sf = ts.createSourceFile('scene.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const arg = exportedScene(ts, sf);
	if (arg === null) return null;
	for (const prop of arg.properties.toReversed()) {
		if (ts.isSpreadAssignment(prop)) return null;
		if (ts.isComputedPropertyName(prop.name)) {
			const key = prop.name.expression;
			if (ts.isStringLiteralLike(key) && key.text !== 'id') continue;
			return null;
		}
		if (prop.name.text !== 'id') continue;
		return ts.isPropertyAssignment(prop) && ts.isStringLiteralLike(prop.initializer) ? prop.initializer.text : null;
	}
	return null;
};

/** 폴더 이름이 장면 id 다. scene.ts 가 선언한 id 가 다르거나 읽을 수 없으면 거절한다(코드를 돌리지 않고 AST 로 본다). */
export async function checkSceneIds(scenes: { id: string; dir: string }[]): Promise<SceneIdMismatch[]> {
	const ts = (await import('typescript')).default;
	const out: SceneIdMismatch[] = [];
	for (const scene of scenes) {
		const text = await readFile(join(scene.dir, 'scene.ts'), 'utf8');
		if (declaredId(ts, text) !== scene.id) out.push(new SceneIdMismatch(SceneName.of(scene.id)));
	}
	return out;
}
