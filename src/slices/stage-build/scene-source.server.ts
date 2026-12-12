import { createHash } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type * as Ts from 'typescript';
import { ForbiddenApi, SceneIdMismatch } from './build.model.ts';
import {
	ApiName,
	ContentPackage,
	ContentPackageFile,
	ContentScenes,
	ContentThemes,
	HubScenes,
	HubThemes,
	SceneName,
	SourcePath,
	TrackedPath,
	type TrackedRoot
} from './generation.values.ts';

// 장면·테마 뿌리의 소스를 읽는다. 세대 id 를 계산하고, 장면 파일의 AST 에서 금지한 API 를 찾는다.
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

/** 세대 id 에 드는 파일: 두 장면 뿌리, 두 테마 뿌리, 내용 패키지 파일 가운데 ContentPackageFile.GENERATION_INPUTS */
export async function readTrackedFiles(hubRoot: string, contentRoot: string): Promise<TrackedFile[]> {
	const hub = await readUnder(join(hubRoot, 'src'), 'hub-src', ['scenes', 'themes']);
	const packageFiles = ContentPackageFile.GENERATION_INPUTS.map((file) => file.name);
	const content = await readUnder(contentRoot, 'content', ['scenes', 'themes', ...packageFiles]);
	return [...hub, ...content];
}

// ---------- 금지한 시계·난수 API, 파일을 import 밖에서 읽는 API ----------

// 이름으로 막는 전역 함수. 한 번 부르는 rAF 와 루프를 가를 수 없어 이름을 막는다(scene-kit 의 nextFrame 을 쓴다)
const FORBIDDEN_GLOBALS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);
// 객체.이름 으로 막는 것. window.Math 처럼 거쳐 부르는 것도 마지막 이름으로 본다
const CLOCK_MEMBERS = new Map([
	['Date', new Set(['now'])],
	['performance', new Set(['now'])],
	['Math', new Set(['random'])]
]);
const FORBIDDEN_MODULES = new Set(['svelte/motion']);
// import.meta.url 은 자산을 바로 읽을 수 있고, 워커의 import 는 별도 빌드로 넘어간다.
const IMPORT_META_URL = 'import.meta.url';
const WORKER_CLASSES = new Set(['Worker', 'SharedWorker']);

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
	return [...(FORBIDDEN_MODULES.has(name) ? [name] : []), ...(worker === null ? [] : [worker])];
};

/** 검사하는 코드 파일. Vite 가 JS 로 묶는 확장자 모두와 Svelte 다. 묶이는 장면 파일은 모두 이 검사를 거친다 */
export const CODE_FILE = /\.(?:[cm]?[jt]sx?|svelte)$/;

// 이름 → 그 이름이 가리키는 시계·난수 객체(const M = Math). 이름의 범위는 가리지 않는다: 같은 이름이면 막는 쪽으로 본다
type Aliases = Map<string, string>;

const objectOf = (aliases: Aliases, name: string | null): string | null =>
	name === null ? null : (aliases.get(name) ?? name);

const memberApi = (object: string | null, member: string | null): string | null => {
	if (object === null || member === null) return null;
	if (CLOCK_MEMBERS.get(object)?.has(member) === true) return `${object}.${member}`;
	return null;
};

// 별칭은 별칭의 별칭(const N = M)까지 따라가도록 바뀌지 않을 때까지 다시 모은다. 한 번에 하나는 늘므로 이름 수만큼이면 끝난다
const learnAliases = (learn: (aliases: Aliases) => boolean): Aliases => {
	const aliases: Aliases = new Map();
	for (let round = 0; round <= CLOCK_MEMBERS.size + 8 && learn(aliases); round++);
	return aliases;
};

const addAlias = (aliases: Aliases, alias: string, object: string | null): boolean => {
	if (object === null || !CLOCK_MEMBERS.has(object) || aliases.get(alias) === object) return false;
	aliases.set(alias, object);
	return true;
};

const scriptKind = (ts: typeof Ts, file: string): Ts.ScriptKind => {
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
	// const M = Math, M = Math, const { Math: M } = window
	const aliases = learnAliases((known) => {
		let changed = false;
		const visit = (node: Ts.Node): void => {
			if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
				if (ts.isIdentifier(node.name)) {
					changed = addAlias(known, node.name.text, objectOf(known, lastName(node.initializer))) || changed;
				} else if (ts.isObjectBindingPattern(node.name)) {
					for (const element of node.name.elements) {
						const key = element.propertyName ?? element.name;
						if (ts.isIdentifier(key) && ts.isIdentifier(element.name)) {
							changed = addAlias(known, element.name.text, key.text) || changed;
						}
					}
				}
			}
			if (
				ts.isBinaryExpression(node) &&
				node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				ts.isIdentifier(node.left)
			) {
				changed = addAlias(known, node.left.text, objectOf(known, lastName(node.right))) || changed;
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
		return changed;
	});
	const objectName = (node: Ts.Node): string | null => objectOf(aliases, lastName(node));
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
	const visit = (node: Ts.Node): void => {
		if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text) && !isDeclaredName(node)) found.push(node.text);
		if (ts.isPropertyAccessExpression(node)) {
			const api = memberApi(objectName(node.expression), node.name.text);
			if (api !== null) found.push(api);
			if (node.name.text === 'url' && isImportMeta(node.expression)) found.push(IMPORT_META_URL);
		}
		if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
			const member = node.argumentExpression.text;
			if (FORBIDDEN_GLOBALS.has(member)) found.push(member);
			const api = memberApi(objectName(node.expression), member);
			if (api !== null) found.push(api);
			if (member === 'url' && isImportMeta(node.expression)) found.push(IMPORT_META_URL);
		}
		// const { now } = Date, const { random: r } = window.Math, const { random } = M, const { url } = import.meta
		if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer !== undefined) {
			const object = objectName(node.initializer);
			const meta = isImportMeta(node.initializer);
			for (const element of node.name.elements) {
				const key = element.propertyName ?? element.name;
				const api = ts.isIdentifier(key) ? memberApi(object, key.text) : null;
				if (api !== null) found.push(api);
				if (meta && ts.isIdentifier(key) && key.text === 'url') found.push(IMPORT_META_URL);
			}
		}
		if (ts.isNewExpression(node)) {
			const name = lastName(node.expression);
			if (name !== null && WORKER_CLASSES.has(name)) found.push(`new ${name}`);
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
		if (moduleName !== null) found.push(...moduleApis(moduleName));
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
};

// Svelte 파일. 두 스크립트와 템플릿의 식을 모두 본다. svelte/compiler 의 AST 는 ESTree 꼴이다.
type EsNode = { type: string; [key: string]: unknown };

const isEsNode = (value: unknown): value is EsNode =>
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
const eachEsNode = (root: unknown, visit: (node: EsNode) => void): void => {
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

const scanSvelteAst = (root: unknown): string[] => {
	const found: string[] = [];
	const aliases = learnAliases((known) => {
		let changed = false;
		eachEsNode(root, (node) => {
			if (node.type === 'VariableDeclarator' && isEsNode(node.id) && node.init !== undefined && node.init !== null) {
				if (node.id.type === 'Identifier' && typeof node.id.name === 'string') {
					changed = addAlias(known, node.id.name, objectOf(known, esName(node.init))) || changed;
				} else if (node.id.type === 'ObjectPattern' && Array.isArray(node.id.properties)) {
					for (const property of node.id.properties) {
						if (!isEsNode(property) || property.type !== 'Property') continue;
						const key = esName(property.key);
						const name = esName(property.value);
						if (key !== null && name !== null) changed = addAlias(known, name, key) || changed;
					}
				}
			}
			if (node.type === 'AssignmentExpression' && node.operator === '=' && isEsNode(node.left)) {
				const name = node.left.type === 'Identifier' ? esName(node.left) : null;
				if (name !== null) changed = addAlias(known, name, objectOf(known, esName(node.right))) || changed;
			}
		});
		return changed;
	});
	const objectName = (node: unknown): string | null => objectOf(aliases, esName(node));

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
			const api = memberApi(objectName(node.object), member);
			if (api !== null) found.push(api);
			if (member === 'url' && isEsImportMeta(node.object)) found.push(IMPORT_META_URL);
		}
		if (node.type === 'VariableDeclarator' && isEsNode(node.id) && node.id.type === 'ObjectPattern') {
			const object = objectName(node.init);
			const meta = isEsImportMeta(node.init);
			const properties = Array.isArray(node.id.properties) ? node.id.properties : [];
			for (const property of properties) {
				const key = isEsNode(property) && property.type === 'Property' ? esName(property.key) : null;
				const api = memberApi(object, key);
				if (api !== null) found.push(api);
				if (meta && key === 'url') found.push(IMPORT_META_URL);
			}
		}
		if (node.type === 'NewExpression') {
			const name = esName(node.callee);
			if (name !== null && WORKER_CLASSES.has(name)) found.push(`new ${name}`);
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
const loadCompilers = (): Promise<Compilers> => {
	compilers ??= (async () => ({
		ts: (await import('typescript')).default,
		parse: (await import('svelte/compiler')).parse
	}))();
	return compilers;
};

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

// 뿌리 아래 장면 코드 파일. 장면끼리 함께 쓰는 폴더(_shared 등)도 본다.
const sceneCodeFiles = async (root: string): Promise<string[]> => {
	const all: string[] = [];
	await walk(root, root, all, new Set());
	return all.filter((rel) => {
		const parts = rel.split('/');
		if (parts.length < 2 || parts.some((p) => p.startsWith('.') || p === 'node_modules')) return false;
		return CODE_FILE.test(rel);
	});
};

/**
 * 두 장면 뿌리의 코드 파일에서 금지한 API 를 찾는다. 장면 폴더가 직접 부르는 것, 별칭으로 부르는 것,
 * window.·globalThis. 를 거쳐 부르는 것을 본다. import한 패키지의 안쪽은 장면 계약 검사(픽셀 대조)가 맡는다.
 * Svelte 파일을 읽지 못하면 그 글을 돌려준다(컴파일 실패로 알린다).
 * 빌드 중에도 묶이는 장면 파일마다 같은 검사를 다시 한다(resolve-plugin). 이 훑기는 거절을 한 번에 모두 알리려는 것이다.
 */
export async function findForbiddenApis(roots: string[]): Promise<{ rejections: ForbiddenApi[]; unreadable: string[] }> {
	const rejections: ForbiddenApi[] = [];
	const unreadable: string[] = [];
	for (const root of roots) {
		for (const rel of await sceneCodeFiles(root)) {
			const scanned = await scanCodeFile(rel, await readFile(join(root, rel), 'utf8'));
			if ('unreadable' in scanned) {
				unreadable.push(`${join(root, rel)}: ${scanned.unreadable}`);
				continue;
			}
			const scene = rel.split('/')[0] ?? rel;
			for (const api of scanned.apis) {
				rejections.push(new ForbiddenApi(SceneName.of(scene), SourcePath.of(join(root, rel)), ApiName.of(api)));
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
