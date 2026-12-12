import { createHash } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type * as Ts from 'typescript';
import { ForbiddenApi, SceneIdMismatch } from './build.model.ts';
import {
	ApiName,
	ContentPackage,
	ContentScenes,
	ContentThemes,
	HubScenes,
	HubThemes,
	SceneName,
	SourcePath,
	TrackedPath,
	type TrackedRoot
} from './generation.values.ts';

// 장면·테마 뿌리의 소스를 읽는다. 세대 id 를 계산하고, 장면 파일의 AST 에서 금지한 시계·난수 API 를 찾는다.
// typescript 와 svelte/compiler 는 쓸 때 불러온다. 서버가 이 슬라이스의 공개 면을 불러와도 이 둘을 싣지 않는다.

// ---------- 세대 id ----------

export type TrackedFile = { path: TrackedPath; bytes: Uint8Array };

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
 * 허브 판과 파일들을 합쳐 sha256 한 앞 16자. 파일마다 뿌리의 역할, 뿌리 기준의 상대 경로, 길이, 바이트를 경로 차례로 넣는다.
 * 기기의 절대 경로는 넣지 않는다. 길이를 넣어 앞 파일의 끝이 뒤 파일로 옮겨 간 두 목록이 섞이지 않게 한다.
 */
export function generationId(hubVersion: string, files: readonly TrackedFile[]): string {
	const keyed = files.map((file) => ({ key: `${roleLabel(file.path.root)}\0${file.path.path}`, bytes: file.bytes }));
	keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	const hash = createHash('sha256');
	hash.update(`hub\0${hubVersion}\0`);
	for (const file of keyed) {
		hash.update(`${file.key}\0${file.bytes.length}\0`);
		hash.update(file.bytes);
	}
	return hash.digest('hex').slice(0, 16);
}

// 훑는 사이에 지워진 항목은 없는 것으로 본다
const GONE = new Set(['ENOENT', 'ENOTDIR', 'ELOOP']);

const isGone = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' && GONE.has(error.code);

const toPosix = (path: string): string => path.split(sep).join('/');

// 뿌리 아래 파일을 모두 모은다. 링크는 따라가되 같은 폴더를 두 번 들어가지 않는다.
const walk = async (base: string, dir: string, out: string[], seen: Set<string>): Promise<void> => {
	let real: string;
	let entries: string[];
	try {
		real = await realpath(dir);
		if (seen.has(real)) return;
		seen.add(real);
		entries = await readdir(dir);
	} catch (error) {
		if (isGone(error)) return;
		throw error;
	}
	for (const name of entries.toSorted()) {
		// 운영체제 파일, 편집기 임시 파일, 설치 폴더는 세대에도 검사에도 들지 않는다
		if (name.startsWith('.') || name === 'node_modules') continue;
		const path = join(dir, name);
		const info = await stat(path).catch((error: unknown) => {
			if (isGone(error)) return null;
			throw error;
		});
		if (info === null) continue;
		if (info.isDirectory()) await walk(base, path, out, seen);
		else if (info.isFile()) out.push(toPosix(relative(base, path)));
	}
};

/** 기준 폴더 아래 paths(그 폴더 기준)를 훑어 세대에 드는 파일만 읽는다. 없는 뿌리는 빈 것이다. */
const readUnder = async (base: string, kind: 'hub-src' | 'content', tops: string[]): Promise<TrackedFile[]> => {
	const found: string[] = [];
	for (const top of tops) {
		const path = join(base, top);
		const info = await stat(path).catch((error: unknown) => {
			if (isGone(error)) return null;
			throw error;
		});
		if (info === null) continue;
		if (info.isDirectory()) await walk(base, path, found, new Set());
		else if (info.isFile()) found.push(top);
	}
	const files: TrackedFile[] = [];
	for (const rel of found) {
		const tracked = TrackedPath.parse(kind, rel);
		if (tracked === null) continue;
		const bytes = await readFile(join(base, rel)).catch((error: unknown) => {
			if (isGone(error)) return null;
			throw error;
		});
		if (bytes !== null) files.push({ path: tracked, bytes });
	}
	return files;
};

/** 세대 id 에 드는 파일: 두 장면 뿌리, 두 테마 뿌리, 내용의 잠금 파일 */
export async function readTrackedFiles(hubRoot: string, contentRoot: string): Promise<TrackedFile[]> {
	const hub = await readUnder(join(hubRoot, 'src'), 'hub-src', ['scenes', 'themes']);
	// package.json 은 설치 표식이 따로 본다. 세대에는 잠금 파일만 넣는다
	const content = await readUnder(contentRoot, 'content', ['scenes', 'themes', 'pnpm-lock.yaml']);
	return [...hub, ...content];
}

// ---------- 금지한 시계·난수 API ----------

// 이름으로 막는 전역 함수. 한 번 부르는 rAF 와 루프를 가를 수 없어 이름을 막는다(scene-kit 의 nextFrame 을 쓴다)
const FORBIDDEN_GLOBALS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);
// 객체.이름 으로 막는 것. window.Math 처럼 거쳐 부르는 것도 마지막 이름으로 본다
const CLOCK_MEMBERS = new Map([
	['Date', new Set(['now'])],
	['performance', new Set(['now'])],
	['Math', new Set(['random'])]
]);
const FORBIDDEN_MODULES = new Set(['svelte/motion']);

const SCRIPT_FILE = /\.(?:ts|mts|js|mjs)$/;

type Finding = { file: string; api: string };

const memberApi = (object: string | null, member: string | null): string | null => {
	if (object === null || member === null) return null;
	if (CLOCK_MEMBERS.get(object)?.has(member) === true) return `${object}.${member}`;
	return null;
};

// TypeScript 파일. 별칭(const raf = window.requestAnimationFrame)도 이름이 나타나는 자리에서 잡힌다.
const scanTs = (ts: typeof Ts, text: string, file: string): string[] => {
	const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const found: string[] = [];
	const lastName = (node: Ts.Node): string | null => {
		if (ts.isIdentifier(node)) return node.text;
		if (ts.isPropertyAccessExpression(node)) return node.name.text;
		return null;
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
	const visit = (node: Ts.Node): void => {
		if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text) && !isDeclaredName(node)) found.push(node.text);
		if (ts.isPropertyAccessExpression(node)) {
			const api = memberApi(lastName(node.expression), node.name.text);
			if (api !== null) found.push(api);
		}
		if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
			const member = node.argumentExpression.text;
			if (FORBIDDEN_GLOBALS.has(member)) found.push(member);
			const api = memberApi(lastName(node.expression), member);
			if (api !== null) found.push(api);
		}
		// const { now } = Date, const { random: r } = window.Math
		if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer !== undefined) {
			const object = lastName(node.initializer);
			for (const element of node.name.elements) {
				const key = element.propertyName ?? element.name;
				const api = ts.isIdentifier(key) ? memberApi(object, key.text) : null;
				if (api !== null) found.push(api);
			}
		}
		const moduleName =
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier !== undefined &&
			ts.isStringLiteral(node.moduleSpecifier)
				? node.moduleSpecifier.text
				: ts.isCallExpression(node) &&
					  node.expression.kind === ts.SyntaxKind.ImportKeyword &&
					  node.arguments[0] !== undefined &&
					  ts.isStringLiteralLike(node.arguments[0])
					? node.arguments[0].text
					: null;
		if (moduleName !== null && FORBIDDEN_MODULES.has(moduleName)) found.push(moduleName);
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
};

// Svelte 파일. 두 스크립트와 템플릿의 식을 모두 본다. svelte/compiler 의 AST 는 ESTree 꼴이다.
type EsNode = { type: string; [key: string]: unknown };

const isEsNode = (value: unknown): value is EsNode =>
	typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

const esName = (node: unknown): string | null => {
	if (!isEsNode(node)) return null;
	if (node.type === 'Identifier' && typeof node.name === 'string') return node.name;
	if (node.type === 'MemberExpression' && node.computed !== true) return esName(node.property);
	return null;
};

const esString = (node: unknown): string | null =>
	isEsNode(node) && node.type === 'Literal' && typeof node.value === 'string' ? node.value : null;

const scanSvelteAst = (root: unknown): string[] => {
	const found: string[] = [];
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
			// 객체 리터럴의 열쇠와 클래스 멤버 이름은 부르는 것이 아니다. 구조 분해({ setTimeout: t } = window)는 읽는 것이다
			const objectKey =
				parent?.type === 'Property' && key === 'key' && parent.computed !== true && grand?.type === 'ObjectExpression';
			const memberName =
				(parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition') && key === 'key';
			if (!objectKey && !memberName) found.push(node.name);
		}
		if (node.type === 'MemberExpression') {
			const member = node.computed === true ? esString(node.property) : esName(node.property);
			if (member !== null && node.computed === true && FORBIDDEN_GLOBALS.has(member)) found.push(member);
			const api = memberApi(esName(node.object), member);
			if (api !== null) found.push(api);
		}
		if (node.type === 'VariableDeclarator' && isEsNode(node.id) && node.id.type === 'ObjectPattern') {
			const object = esName(node.init);
			const properties = Array.isArray(node.id.properties) ? node.id.properties : [];
			for (const property of properties) {
				const api = isEsNode(property) && property.type === 'Property' ? memberApi(object, esName(property.key)) : null;
				if (api !== null) found.push(api);
			}
		}
		const moduleName =
			node.type === 'ImportDeclaration' ||
			node.type === 'ExportNamedDeclaration' ||
			node.type === 'ExportAllDeclaration' ||
			node.type === 'ImportExpression'
				? esString(node.source)
				: null;
		if (moduleName !== null && FORBIDDEN_MODULES.has(moduleName)) found.push(moduleName);
		for (const [k, v] of Object.entries(node)) visit(v, node, parent, k);
	};
	visit(root, null, null, '');
	return found;
};

// 뿌리 아래 장면 코드 파일. 장면끼리 함께 쓰는 폴더(_shared 등)도 본다.
const sceneCodeFiles = async (root: string): Promise<string[]> => {
	const all: string[] = [];
	await walk(root, root, all, new Set());
	return all.filter((rel) => {
		const parts = rel.split('/');
		if (parts.length < 2 || parts.some((p) => p.startsWith('.') || p === 'node_modules')) return false;
		return SCRIPT_FILE.test(rel) || rel.endsWith('.svelte');
	});
};

/**
 * 두 장면 뿌리의 코드 파일에서 금지한 API 를 찾는다. 장면 폴더가 직접 부르는 것, 별칭으로 부르는 것,
 * window.·globalThis. 를 거쳐 부르는 것을 본다. import한 패키지의 안쪽은 장면 계약 검사(픽셀 대조)가 맡는다.
 * Svelte 파일을 읽지 못하면 그 글을 돌려준다(컴파일 실패로 알린다).
 */
export async function findForbiddenApis(roots: string[]): Promise<{ rejections: ForbiddenApi[]; unreadable: string[] }> {
	const ts = (await import('typescript')).default;
	const { parse } = await import('svelte/compiler');
	const rejections: ForbiddenApi[] = [];
	const unreadable: string[] = [];
	for (const root of roots) {
		for (const rel of await sceneCodeFiles(root)) {
			const text = await readFile(join(root, rel), 'utf8');
			let found: Finding[];
			if (rel.endsWith('.svelte')) {
				let ast: unknown;
				try {
					ast = parse(text, { modern: true, filename: rel });
				} catch (error) {
					unreadable.push(`${rel}: ${error instanceof Error ? error.message : String(error)}`);
					continue;
				}
				found = scanSvelteAst(ast).map((api) => ({ file: rel, api }));
			} else {
				found = scanTs(ts, text, rel).map((api) => ({ file: rel, api }));
			}
			const scene = rel.split('/')[0] ?? rel;
			const reported = new Set<string>();
			for (const f of found) {
				if (reported.has(f.api)) continue;
				reported.add(f.api);
				rejections.push(new ForbiddenApi(SceneName.of(scene), SourcePath.of(f.file), ApiName.of(f.api)));
			}
		}
	}
	return { rejections, unreadable };
}

// ---------- scene.ts 의 id ----------

// defineScene({ id: '…' }) 의 id 글자. 읽을 수 없으면 null.
const declaredId = (ts: typeof Ts, text: string): string | null => {
	const sf = ts.createSourceFile('scene.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	let id: string | null = null;
	const visit = (node: Ts.Node): void => {
		if (
			id === null &&
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === 'defineScene'
		) {
			const arg = node.arguments[0];
			if (arg !== undefined && ts.isObjectLiteralExpression(arg)) {
				for (const prop of arg.properties) {
					if (
						ts.isPropertyAssignment(prop) &&
						ts.isIdentifier(prop.name) &&
						prop.name.text === 'id' &&
						ts.isStringLiteralLike(prop.initializer)
					) {
						id = prop.initializer.text;
					}
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return id;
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
