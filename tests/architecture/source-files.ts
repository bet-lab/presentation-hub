// 아키텍처 시험이 읽는 소스 트리와 import 그래프.
// 규칙은 파일 목록만 받는다. 그 목록을 리포 뿌리에 겹친 가상 트리로 보고, 설치된 패키지와
// `svelte-kit sync` 의 산출물만 실제 디스크에서 읽는다. 그래서 예시 폴더도 리포와 같은 규칙으로 풀린다.
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { parse as parseSvelte } from 'svelte/compiler';
import ts from 'typescript';
import { createFilter } from 'vite';
import { ENVIRONMENTS, exportsEverywhere, importsEverywhere, resolveExports, type How } from './package-map.ts';

/**
 * 리포 뿌리 기준 경로와 그 글. 심볼릭 링크는 따라가 읽지 않고 link 에 가리키는 곳(적힌 그대로)을 싣는다.
 * 검사는 링크의 경로를 보지만 Node 와 번들러는 진짜 파일을 부르므로, 링크는 그래프가 책임질 수 없는 자리다.
 */
export type SourceFile = { path: string; text: string; link?: string };

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

// 굽기에 진입점으로 넘기는 셸. src/ 밖에 있어 그래프의 시작점으로 따로 넣는다.
export const SHELL_DIR = 'tests/fixtures/probe-shell';
export const SHELL_ENTRY = `${SHELL_DIR}/main.ts`;

const posix = path.posix;

// ---------- 읽기 ----------

const walk = (root: string, rel: string, out: SourceFile[]): void => {
	for (const name of readdirSync(path.join(root, rel)).sort()) {
		if (name === '.DS_Store') continue;
		const child = rel === '' ? name : `${rel}/${name}`;
		const full = path.join(root, child);
		const stat = lstatSync(full);
		// 링크는 파일로 가든 폴더로 가든 따라가지 않는다
		if (stat.isSymbolicLink()) out.push({ path: child, text: '', link: readlinkSync(full) });
		else if (stat.isDirectory()) walk(root, child, out);
		else out.push({ path: child, text: readFileSync(full, 'utf8') });
	}
};

/** 폴더 하나를 통째로 읽는다. 예시 폴더의 expect.json 은 규칙이 읽을 파일이 아니다. */
export const loadTree = (root: string): SourceFile[] => {
	const out: SourceFile[] = [];
	walk(root, '', out);
	return out.filter((file) => file.path !== 'expect.json');
};

/** 리포의 src/, 셸 폴더(없으면 빈 것), 그리고 모듈 해석에 쓰는 뿌리의 설정 파일을 읽는다. */
export const loadRepo = (): SourceFile[] => {
	const out: SourceFile[] = [];
	for (const dir of ['src', SHELL_DIR]) {
		if (!existsSync(path.join(REPO_ROOT, dir))) continue;
		const inner: SourceFile[] = [];
		walk(path.join(REPO_ROOT, dir), '', inner);
		out.push(...inner.map((file) => ({ ...file, path: `${dir}/${file.path}` })));
	}
	for (const name of ['package.json', 'pnpm-workspace.yaml', 'vite.config.ts']) {
		const full = path.join(REPO_ROOT, name);
		if (existsSync(full)) out.push({ path: name, text: readFileSync(full, 'utf8') });
	}
	return out;
};

// ---------- 경로의 자리 ----------

export const ENGINE_SLICES = ['timeline', 'playback', 'stage', 'presenter-link'];

export const sliceOf = (p: string): string | null => /^src\/slices\/([^/]+)\/./.exec(p)?.[1] ?? null;
export const isSliceFace = (p: string): boolean => /^src\/slices\/[^/]+\/index(\.server)?\.ts$/.test(p);
export const isPlatform = (p: string): boolean => p.startsWith('src/platform/');
export const isSceneKit = (p: string): boolean => p.startsWith('src/scene-kit/');
export const isHubUi = (p: string): boolean => p.startsWith('src/hub-ui/');
/**
 * 플레이어 문서에 실리는 쪽: 플레이어 진입점, scene-kit, 기본 장면, 기본 테마(ADR-0017 규칙 3).
 * 이 파일들은 SvelteKit 설정이 없는 빌드(vite.builder.config.ts 의 세대 빌드, 내용 리포)에서도 컴파일된다.
 */
export const isPlayerSide = (p: string): boolean =>
	p.startsWith('src/apps/player/') || isSceneKit(p) || p.startsWith('src/scenes/') || p.startsWith('src/themes/');
// shadcn-svelte CLI 가 만든 부품. 손으로 고치지 않으므로 CLI 가 적은 import 꼴(확장자를 다르게 적거나 빼기)을 받는다(ADR-0017 규칙 4)
export const isGeneratedUi = (p: string): boolean => p.startsWith('src/hub-ui/ui/');
export const isShellFile = (p: string): boolean => p.startsWith(`${SHELL_DIR}/`);
// SvelteKit 의 서버 전용 이름과 platform 은 브라우저에 실리면 안 된다
export const isServerOnly = (p: string): boolean => /\.server\.(ts|js|mjs|cjs|mts|cts)$/.test(p) || isPlatform(p);

// 그래프가 읽는 모듈. 여기 없는 확장자의 리포 파일을 import하면 unresolved-import 가 실패한다.
const CODE = /\.(ts|js|mjs|cjs|mts|cts|svelte)$/;
const UNSUPPORTED_MODULE = /\.(jsx|tsx|vue)$/;
const JS_MODULE = /\.(js|mjs|cjs)$/;
// .svelte 의 스크립트와 템플릿 식을 타입 검사기에 넣을 때 쓰는 가상 파일 이름
const SVELTE_SCRIPT = '.__script.ts';
export const isCodeFile = (p: string): boolean => (p.startsWith('src/') || isShellFile(p)) && CODE.test(p);

export type Role =
	| 'values'
	| 'model'
	| 'decide'
	| 'wire'
	| 'server'
	| 'client'
	| 'svelte'
	| 'svelte-ts'
	| 'ports'
	| 'index'
	| 'index-server'
	| 'test';

const SUFFIXES: [string, Role][] = [
	['.test.ts', 'test'],
	['.svelte.ts', 'svelte-ts'],
	['.values.ts', 'values'],
	['.model.ts', 'model'],
	['.decide.ts', 'decide'],
	['.wire.ts', 'wire'],
	['.server.ts', 'server'],
	['.client.ts', 'client'],
	['.svelte', 'svelte']
];

/** 슬라이스 파일의 역할. 접미사가 없으면 null. */
export const roleOf = (p: string): Role | null => {
	const base = posix.basename(p);
	if (base === 'index.server.ts') return 'index-server';
	if (base === 'index.ts') return 'index';
	if (base === 'ports.ts') return 'ports';
	for (const [suffix, role] of SUFFIXES) if (base.endsWith(suffix) && base.length > suffix.length) return role;
	return null;
};

// ---------- 리포의 tsconfig ----------

let compilerOptions: ts.CompilerOptions | undefined;
const options = (): ts.CompilerOptions => {
	if (compilerOptions !== undefined) return compilerOptions;
	const file = path.join(REPO_ROOT, 'tsconfig.json');
	const config = ts.readConfigFile(file, ts.sys.readFile);
	if (config.error !== undefined) throw new Error(`tsconfig.json 을 읽지 못했다: ${config.error.messageText}`);
	const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, REPO_ROOT, undefined, file);
	compilerOptions = { ...parsed.options, noEmit: true };
	return compilerOptions;
};

// 설치된 패키지와 lib 의 SourceFile 은 프로그램마다 다시 읽지 않는다
const realSourceFiles = new Map<string, ts.SourceFile | undefined>();

// ---------- SvelteKit 이 자리를 정한 파일 ----------

export type KitPaths = {
	routes: string;
	hooksClient: string | null;
	hooksServer: string | null;
	hooksUniversal: string | null;
	params: string | null;
	serviceWorker: string | null;
	/** `sveltekit({ alias })` 의 이름과 리포 뿌리 기준 경로. 긴 이름이 앞이다 */
	alias: [string, string][];
};

type KitFiles = {
	src: string;
	routes?: string;
	params?: string;
	serviceWorker?: string;
	hooks: { client?: string; server?: string; universal?: string };
	alias: [string, string][];
};

const literalProps = (node: ts.ObjectLiteralExpression, where: string): Map<string, ts.Expression> => {
	const out = new Map<string, ts.Expression>();
	for (const prop of node.properties) {
		if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
			throw new Error(`vite.config.ts 의 ${where} 를 글자 그대로 읽지 못했다`);
		}
		out.set(prop.name.text, prop.initializer);
	}
	return out;
};

const stringProp = (props: Map<string, ts.Expression>, key: string, where: string): string | undefined => {
	const value = props.get(key);
	if (value === undefined) return undefined;
	if (!ts.isStringLiteralLike(value)) throw new Error(`vite.config.ts 의 ${where}.${key} 가 문자열이 아니다`);
	return posix.normalize(value.text).replace(/\/$/, '');
};

/**
 * `sveltekit({ alias })` 의 이름과 경로. SvelteKit 은 이름 그 자체와 `이름/…` 을 그 경로로 바꾼다.
 * 경로는 리포 뿌리 기준이어야 하고, 리포 밖이나 절대 경로, `/*` 꼴의 이름은 읽지 않고 실패한다.
 */
const readAlias = (node: ts.Expression): [string, string][] => {
	if (!ts.isObjectLiteralExpression(node)) throw new Error('vite.config.ts 의 alias 를 읽지 못했다');
	const props = literalProps(node, 'alias');
	const out: [string, string][] = [];
	for (const name of props.keys()) {
		const target = stringProp(props, name, 'alias') ?? '';
		if (name.includes('*') || name.endsWith('/')) throw new Error(`vite.config.ts 의 alias 이름을 읽지 못했다: ${name}`);
		if (target === '' || target === '.' || target === '..' || target.startsWith('../') || posix.isAbsolute(target)) {
			throw new Error(`vite.config.ts 의 alias 가 리포 안의 경로가 아니다: ${name}`);
		}
		out.push([name, target]);
	}
	return out.sort((a, b) => b[0].length - a[0].length);
};

/**
 * `sveltekit({ files, alias })` 의 값을 AST 에서 읽는다. 없으면 SvelteKit 의 기본 자리다.
 * 설정 파일을 실행하지 않으려고 글자로 적은 객체만 받고, 읽을 수 없으면 실패한다.
 */
const readKitFiles = (config: string | undefined): KitFiles => {
	const files: KitFiles = { src: 'src', hooks: {}, alias: [] };
	if (config === undefined) return files;
	const sf = ts.createSourceFile('vite.config.ts', config, ts.ScriptTarget.Latest, true);
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'sveltekit') {
			const arg = node.arguments[0];
			if (arg === undefined) return;
			if (!ts.isObjectLiteralExpression(arg)) throw new Error('vite.config.ts 의 sveltekit() 인자를 읽지 못했다');
			const kitProps = literalProps(arg, 'sveltekit()');
			const aliasNode = kitProps.get('alias');
			if (aliasNode !== undefined) files.alias = readAlias(aliasNode);
			const filesNode = kitProps.get('files');
			if (filesNode === undefined) return;
			if (!ts.isObjectLiteralExpression(filesNode)) throw new Error('vite.config.ts 의 files 를 읽지 못했다');
			const props = literalProps(filesNode, 'files');
			files.src = stringProp(props, 'src', 'files') ?? 'src';
			files.routes = stringProp(props, 'routes', 'files');
			files.params = stringProp(props, 'params', 'files');
			files.serviceWorker = stringProp(props, 'serviceWorker', 'files');
			const hooks = props.get('hooks');
			if (hooks !== undefined) {
				if (!ts.isObjectLiteralExpression(hooks)) throw new Error('vite.config.ts 의 files.hooks 를 읽지 못했다');
				const hookProps = literalProps(hooks, 'files.hooks');
				files.hooks = {
					client: stringProp(hookProps, 'client', 'files.hooks'),
					server: stringProp(hookProps, 'server', 'files.hooks'),
					universal: stringProp(hookProps, 'universal', 'files.hooks')
				};
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return files;
};

// ---------- import 그래프 ----------

export type Target =
	| { kind: 'repo'; path: string }
	| { kind: 'package'; name: string }
	| { kind: 'builtin'; name: string }
	| { kind: 'kit'; name: string }
	| { kind: 'unresolved'; reason: string };

/**
 * import 간선. via 는 부른 구문이 import 가 아닐 때만 적는다.
 * require 는 CommonJS 의 require() 이고, types·path 는 세 줄 슬래시 참조(`/// <reference … />`)다.
 */
export type Edge = { from: string; spec: string; line: number; target: Target; via?: 'require' | 'types' | 'path' };

// 이 리포의 작업 공간 패키지가 쓰는 이름 공간
const WORKSPACE_SCOPE = '@presentation-hub/';

const packageName = (spec: string): string => {
	const parts = spec.split('/');
	return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? spec);
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const SPLIT_BY_ENVIRONMENT = '실행 환경의 조건에 따라 대상이 달라져 한 파일로 풀 수 없다';
const SPLIT_BY_TYPES = 'TypeScript 가 보는 대상과 실행 때의 대상이 달라 한 파일로 풀 수 없다';

// SvelteKit 의 라우트 파일 문법(create_manifest_data): 컴포넌트는 `+page@<아무 이름>`, universal 모듈은 `+page`·`+layout`
const isRouteEntry = (base: string): boolean => {
	if (!base.startsWith('+') || /\.(test|spec|stories)\./.test(base) || base.endsWith('.d.ts')) return false;
	if (base.endsWith('.svelte')) return /^\+(page(@.*)?|layout(@.*)?|error)$/.test(base.slice(0, -'.svelte'.length));
	const module = /^(.*)\.(js|ts)$/.exec(base);
	return module !== null && /^\+(page|layout)(@[a-zA-Z0-9_-]*)?$/.test(module[1] ?? '');
};

type SvelteNode = { type: string; start: number; [key: string]: unknown };
const isSvelteNode = (value: unknown): value is SvelteNode =>
	isObject(value) && typeof value.type === 'string' && typeof value.start === 'number';

/** Svelte AST 를 돌며 type 이 있는 마디를 모두 넘긴다 */
export const walkSvelte = (node: unknown, visit: (node: SvelteNode) => void): void => {
	if (Array.isArray(node)) {
		for (const child of node) walkSvelte(child, visit);
		return;
	}
	if (!isObject(node)) return;
	if (isSvelteNode(node)) visit(node);
	for (const value of Object.values(node)) if (isObject(value)) walkSvelte(value, visit);
};

type Span = { start: number; end: number; kind: 'script' | 'statement' | 'expression' };

// 템플릿에서 식을 담는 열쇠. each 의 context, await 의 value 같은 패턴은 식이 아니다.
const EXPRESSION_KEYS = new Set(['expression', 'test', 'key', 'tag']);

/** 템플릿의 식(표현식 태그, 속성, 지시자, 블록의 조건)과 {@const} 선언의 위치 */
const templateSpans = (node: unknown, out: Span[]): void => {
	if (Array.isArray(node)) {
		for (const child of node) templateSpans(child, out);
		return;
	}
	if (!isObject(node)) return;
	for (const [key, value] of Object.entries(node)) {
		if (key === 'metadata' || !isObject(value)) continue;
		const expression = EXPRESSION_KEYS.has(key) || key === 'declaration';
		if (expression && isSvelteNode(value) && typeof value['end'] === 'number') {
			out.push({ start: value.start, end: value['end'], kind: key === 'declaration' ? 'statement' : 'expression' });
		} else {
			templateSpans(value, out);
		}
	}
};

/**
 * 스크립트와 템플릿 식만 남기고 나머지를 공백으로 지운다. 줄과 위치는 원본과 같다.
 * 식마다 앞의 지운 자리에 `;(`, 뒤에 `)` 를 넣어 따로 선 문장으로 읽히게 한다. 자리가 모자라면 `;` 만 넣는다.
 */
const maskSvelte = (text: string, spans: Span[]): string => {
	const keep = new Uint8Array(text.length);
	for (const span of spans) keep.fill(1, span.start, span.end);
	const out: string[] = [];
	// Svelte 의 위치는 UTF-16 단위이므로 글자 단위로 지운다
	for (let i = 0; i < text.length; i += 1) {
		const ch = text.charAt(i);
		out.push(keep[i] === 1 || ch === '\n' ? ch : ' ');
	}
	const used = new Set<number>();
	const free = (from: number, step: number, count: number): number[] => {
		const found: number[] = [];
		for (let i = from; i >= 0 && i < text.length && keep[i] === 0 && found.length < count; i += step) {
			const ch = text.charAt(i);
			if (ch !== '\n' && ch !== '\r' && !used.has(i)) found.push(i);
		}
		return found;
	};
	for (const span of [...spans].sort((x, y) => x.start - y.start)) {
		const before = free(span.start - 1, -1, 2);
		const after = free(span.end, 1, 1);
		const [first, second] = before;
		if (span.kind === 'expression' && first !== undefined && second !== undefined && after[0] !== undefined) {
			out[second] = ';';
			out[first] = '(';
			out[after[0]] = ')';
			used.add(second).add(first).add(after[0]);
		} else if (first !== undefined) {
			out[first] = ';';
			used.add(first);
		}
	}
	return out.join('');
};

const scriptSpan = (script: unknown): [number, number] | null => {
	if (!isObject(script) || !isObject(script.content)) return null;
	const { start, end } = script.content;
	return typeof start === 'number' && typeof end === 'number' ? [start, end] : null;
};

/**
 * 부르는 쪽의 식에서 괄호, 쉼표 식의 앞부분, TypeScript 의 타입 표기(as, satisfies, !, <T>x, f<T>)를 벗긴다.
 * 번들러는 타입 표기가 지워진 `(require)(…)`·`(0, require)(…)` 도 CommonJS require 로 묶는다.
 */
const unwrapExpression = (node: ts.Expression): ts.Expression => {
	let current = node;
	for (;;) {
		if (
			ts.isParenthesizedExpression(current) ||
			ts.isAsExpression(current) ||
			ts.isSatisfiesExpression(current) ||
			ts.isNonNullExpression(current) ||
			ts.isTypeAssertionExpression(current) ||
			ts.isExpressionWithTypeArguments(current)
		) {
			current = current.expression;
		} else if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.CommaToken) {
			current = current.right;
		} else {
			return current;
		}
	}
};

// require 를 속성으로 가진 전역 값. module.require 와 globalThis.require 같은 꼴도 require 로 본다.
const REQUIRE_HOLDERS = ['module', 'globalThis', 'global', 'window', 'self'];

// 이 자리의 식별자는 값을 가리키지 않는다(선언의 이름, 속성 이름, 이름표)
export const isNamePosition = (node: ts.Identifier): boolean => {
	const parent = node.parent;
	if (ts.isShorthandPropertyAssignment(parent)) return false;
	if (ts.isQualifiedName(parent)) return true;
	return ['name', 'propertyName', 'label'].some((key) => Reflect.get(parent, key) === node);
};

/** 타입 전용 import와 검사기가 만든 CommonJS 선언은 실행 때 지역 이름을 묶지 않는다. */
const isBinding = (node: ts.Node): boolean =>
	ts.isVariableDeclaration(node) ||
	ts.isParameter(node) ||
	ts.isBindingElement(node) ||
	ts.isFunctionDeclaration(node) ||
	ts.isFunctionExpression(node) ||
	ts.isClassDeclaration(node) ||
	ts.isClassExpression(node) ||
	ts.isEnumDeclaration(node) ||
	ts.isModuleDeclaration(node) ||
	(ts.isImportClause(node) && !node.isTypeOnly) ||
	(ts.isImportSpecifier(node) && !node.isTypeOnly && !node.parent.parent.isTypeOnly) ||
	(ts.isNamespaceImport(node) && !node.parent.isTypeOnly) ||
	(ts.isImportEqualsDeclaration(node) && !node.isTypeOnly);

// declare 로만 적은 선언(그 자신이나 감싼 문장·`declare global`·`declare module` 블록, .d.ts)은 실행 때 이름을 묶지 않는다
const isAmbient = (node: ts.Node): boolean => {
	if (node.getSourceFile().isDeclarationFile) return true;
	for (let current: ts.Node | undefined = node; current !== undefined; current = current.parent) {
		const modifiers = ts.canHaveModifiers(current) ? (ts.getModifiers(current) ?? []) : [];
		if (modifiers.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return true;
	}
	return false;
};

// `typeof require` 는 불러오지 않는다
const isTypeofOperand = (node: ts.Node): boolean => {
	let current = node;
	while (ts.isParenthesizedExpression(current.parent)) current = current.parent;
	return ts.isTypeOfExpression(current.parent);
};

/** 모듈 전체(default·namespace·동적 import·require)도 createRequire를 내준다. */
const importsCreateRequire = (spec: string, node: ts.Node): boolean => {
	if (spec !== 'module' && spec !== 'node:module') return false;
	const exposes = (item: ts.ImportSpecifier | ts.ExportSpecifier): boolean =>
		['createRequire', 'default', 'Module'].includes((item.propertyName ?? item.name).text);
	if (ts.isImportDeclaration(node)) {
		const clause = node.importClause;
		if (!clause) return false;
		const bindings = clause.namedBindings;
		return !!clause.name || !!bindings && (ts.isNamespaceImport(bindings) || bindings.elements.some(exposes));
	}
	if (ts.isExportDeclaration(node)) {
		const clause = node.exportClause;
		return !clause || ts.isNamespaceExport(clause) || clause.elements.some(exposes);
	}
	if (ts.isImportTypeNode(node) && node.qualifier) {
		let name = node.qualifier;
		while (ts.isQualifiedName(name)) name = name.left;
		return ['createRequire', 'default', 'Module'].includes(name.text);
	}
	return true;
};

const isGlobCall = (call: ts.CallExpression): boolean => {
	const callee = unwrapExpression(call.expression);
	if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'glob') return false;
	const meta = unwrapExpression(callee.expression);
	return ts.isMetaProperty(meta) && meta.keywordToken === ts.SyntaxKind.ImportKeyword && meta.name.text === 'meta';
};

/** 디스크가 아니라 분석 중인 트리에서 고른다. 빈 결과와 정적으로 풀 수 없는 패턴을 구분한다. */
const globTargets = (call: ts.CallExpression, from: string, files: Iterable<string>): string[] | undefined => {
	const [arg, options] = call.arguments;
	if (!arg || call.arguments.length > 2) return undefined;
	const patterns = ts.isArrayLiteralExpression(arg) ? arg.elements : [arg];
	let base = posix.dirname(from);
	let exhaustive = false;
	let caseSensitive = true;
	if (options) {
		if (!ts.isObjectLiteralExpression(options)) return undefined;
		for (const prop of options.properties) {
			if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) return undefined;
			const key = prop.name.text;
			const value = prop.initializer;
			if (key === 'base') {
				if (!ts.isStringLiteralLike(value)) return undefined;
				base = value.text.startsWith('/') ? posix.normalize(value.text).slice(1) : posix.join(posix.dirname(from), value.text);
				if (base === '..' || base.startsWith('../')) return undefined;
			} else if (key === 'caseSensitive' || key === 'exhaustive') {
				if (value.kind !== ts.SyntaxKind.TrueKeyword && value.kind !== ts.SyntaxKind.FalseKeyword) return undefined;
				if (key === 'caseSensitive') caseSensitive = value.kind === ts.SyntaxKind.TrueKeyword;
				else exhaustive = value.kind === ts.SyntaxKind.TrueKeyword;
			}
		}
	}
	const normalize = (s: string): string => caseSensitive ? s : s.toLowerCase();
	const include: ((name: string) => boolean)[] = [];
	const exclude: ((name: string) => boolean)[] = [];
	for (const literal of patterns) {
		if (!ts.isStringLiteralLike(literal)) return undefined;
		const negative = literal.text.startsWith('!');
		const spec = negative ? literal.text.slice(1) : literal.text;
		if (!/^(?:\.\.?\/|\/|\*\*)/.test(spec)) return undefined;
		// 패턴에는 글자·숫자·_·-·.·/·* 만 받는다. 괄호·대괄호·중괄호·?·@·+·!·역슬래시는 이 검사의 필터와 Vite 의 glob 이
		// 다르게 읽을 수 있어(예: 라우트 그룹 (app)), 같은 파일 집합을 얻는다고 말할 수 없다. 그런 패턴은 풀 수 없는 것으로 본다
		if (!/^[\w./*-]+$/.test(spec)) return undefined;
		// (app)·[id] 같은 기준 폴더 이름이 패턴 문법으로 읽히지 않게 경로와 패턴을 따로 비교한다.
		let dir = spec.startsWith('.') ? base : '.';
		let pattern = normalize(posix.normalize(spec.replace(/^\//, '')));
		while (pattern.startsWith('../')) {
			if (dir === '.' || dir === '') return undefined;
			dir = posix.dirname(dir);
			pattern = pattern.slice(3);
		}
		const prefix = dir && dir !== '.' ? normalize(dir.replace(/\/$/, '') + '/') : '';
		const match = createFilter(pattern, undefined, { resolve: false });
		const matches = negative ? exclude : include;
		matches.push((name) => {
			if (!name.startsWith(prefix)) return false;
			const relative = name.slice(prefix.length);
			// Vite의 필터는 숨김 파일도 고른다. 기본 모드에서는 점을 명시한 경로만 고른다.
			return match(relative) && (exhaustive || !/(^|\/)\./.test(relative) || posix.matchesGlob(relative, pattern));
		});
	}
	return [...files].filter((file) => {
		if (file === from) return false;
		const name = normalize(file);
		if (!exhaustive && name.split('/').includes('node_modules')) return false;
		return include.some((match) => match(name)) && !exclude.some((match) => match(name));
	}).sort();
};

export type Computed = {
	line: number;
	kind:
		| 'import'
		| 'require'
		| 'require-value'
		| 'create-require'
		| 'glob'
		| 'unknown'
		| 'import-equals'
		| 'resolution-mode';
};

/** import 속성에 resolution-mode 가 있는가. TypeScript 만 이 속성으로 import 와 require 의 조건을 바꿔 푼다 */
const hasResolutionMode = (attributes: ts.ImportAttributes | undefined): boolean =>
	attributes !== undefined && attributes.elements.some((element) => element.name.text === 'resolution-mode');

export class Analysis {
	readonly files: Map<string, string>;
	readonly code: string[];
	/** 심볼릭 링크인 경로와 그 링크가 가리키는 곳(적힌 그대로) */
	readonly links: Map<string, string>;
	readonly kit: KitPaths;
	private readonly dirs = new Set<string>(['']);
	private readonly parsedFiles = new Map<string, ts.SourceFile>();
	private readonly svelteTemplates = new Map<string, unknown>();
	private readonly requireFiles = new Map<string, { outer: ts.SourceFile; inner: ts.SourceFile } | null>();
	private readonly edgeMap = new Map<string, Edge[]>();
	private readonly computedMap = new Map<string, Computed[]>();
	private programValue: ts.Program | undefined;
	private kitNames: Set<string> | undefined;
	private workspaceValue: Map<string, string> | undefined;
	private readonly host: ts.ModuleResolutionHost;

	/** 파일을 모두 파싱한 뒤에만 타입 검사기를 만들어 파일 순서와 무관하게 이름과 경로를 푼다. */
	constructor(list: SourceFile[]) {
		this.files = new Map(list.map((file) => [file.path, file.text]));
		this.links = new Map(list.flatMap((file) => (file.link === undefined ? [] : [[file.path, file.link]])));
		for (const file of list) {
			let dir = posix.dirname(file.path);
			while (dir !== '.' && !this.dirs.has(dir)) {
				this.dirs.add(dir);
				dir = posix.dirname(dir);
			}
		}
		// node_modules 의 작업 공간 패키지 링크는 읽은 파일의 그 패키지 폴더로 본다. 실제 링크를 따라가면
		// TypeScript 가 디스크의 package.json 을 읽어, 읽은 파일과 다른 exports 로 대상을 고른다
		this.host = {
			fileExists: (abs) => {
				const linked = this.linked(abs);
				if (linked !== null) return this.files.has(linked);
				return this.isReal(abs) ? ts.sys.fileExists(abs) : this.files.has(this.rel(abs));
			},
			readFile: (abs) => {
				const linked = this.linked(abs);
				if (linked !== null) return this.files.get(linked);
				return this.isReal(abs) ? ts.sys.readFile(abs) : this.files.get(this.rel(abs));
			},
			directoryExists: (abs) => {
				const linked = this.linked(abs);
				if (linked !== null) return this.dirs.has(linked);
				return this.isReal(abs) ? ts.sys.directoryExists(abs) : this.dirs.has(this.rel(abs));
			},
			getDirectories: (abs) => {
				const linked = this.linked(abs);
				if (linked !== null) return this.childDirs(linked);
				return this.isReal(abs) ? ts.sys.getDirectories(abs) : this.childDirs(this.rel(abs));
			},
			realpath: (abs) => {
				const linked = this.linked(abs);
				if (linked !== null) return this.abs(linked);
				return this.isReal(abs) && existsSync(abs) ? realpathSync(abs) : abs;
			},
			getCurrentDirectory: () => REPO_ROOT,
			useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames
		};
		this.code = [...this.files.keys()].filter(isCodeFile);
		this.kit = this.readKit();
		// 모든 파일을 먼저 읽고 나서 import 를 푼다. 푸는 중에 $app/* 를 찾으려 타입 프로그램을 만들면
		// 그 프로그램은 그때까지 읽은 .svelte 만 담고 남기 때문이다(파일 순서에 따라 판정이 달라졌다).
		for (const p of this.code) this.scan(p);
		// require 는 이름이 아니라 묶인 자리로 가르므로 타입 검사기가 필요하다. 모든 파일을 읽은 뒤에 본다.
		for (const [p, scopes] of this.requireFiles) {
			if (scopes) {
				this.scanRequires(p, scopes.outer);
				this.scanRequires(p, scopes.inner, scopes.outer);
			} else {
				this.scanRequires(p, this.programFile(p));
			}
		}
		for (const p of this.code) {
			for (const edge of this.edges(p)) edge.target = this.resolve(edge);
		}
	}

	// 리포 뿌리 밖, node_modules, .svelte-kit 만 실제 디스크다
	private isReal(abs: string): boolean {
		const rel = path.relative(REPO_ROOT, abs);
		if (rel.startsWith('..') || path.isAbsolute(rel)) return true;
		const head = rel.split(path.sep)[0];
		return head === 'node_modules' || head === '.svelte-kit';
	}

	/** 뿌리 node_modules 아래 작업 공간 패키지 링크 안의 경로면 그 패키지 폴더 안의 리포 경로, 아니면 null */
	private linked(abs: string): string | null {
		const rel = this.rel(abs);
		if (!rel.startsWith('node_modules/')) return null;
		const inside = rel.slice('node_modules/'.length);
		for (const [name, dir] of this.workspace()) {
			if (inside === name) return dir;
			if (inside.startsWith(`${name}/`)) return `${dir}/${inside.slice(name.length + 1)}`;
		}
		return null;
	}

	private rel(abs: string): string {
		const rel = path.relative(REPO_ROOT, abs).split(path.sep).join('/');
		return rel;
	}

	abs(p: string): string {
		return path.join(REPO_ROOT, p);
	}

	private childDirs(dir: string): string[] {
		const prefix = dir === '' ? '' : `${dir}/`;
		return [...this.dirs].filter((d) => d !== dir && d.startsWith(prefix) && !d.slice(prefix.length).includes('/'));
	}

	isDir(p: string): boolean {
		return this.dirs.has(p);
	}

	// ---------- SvelteKit ----------

	/** SvelteKit 의 resolve_entry 와 같다. 파일, 폴더의 index, 같은 폴더의 `이름.js`·`이름.ts` 순이다. */
	resolveEntry(entry: string): string | null {
		if (this.files.has(entry)) return entry;
		const exts = ['.js', '.ts'];
		if (this.isDir(entry) && exts.some((ext) => this.files.has(`${entry}/index${ext}`))) {
			return this.resolveEntry(`${entry}/index`);
		}
		const dir = posix.dirname(entry);
		const base = posix.basename(entry);
		for (const name of [base, ...exts.map((ext) => base + ext)].sort()) {
			const candidate = dir === '.' ? name : `${dir}/${name}`;
			if (this.files.has(candidate)) return candidate;
		}
		return null;
	}

	private readKit(): KitPaths {
		const files = readKitFiles(this.files.get('vite.config.ts'));
		const src = files.src;
		return {
			routes: files.routes ?? `${src}/routes`,
			hooksClient: this.resolveEntry(files.hooks.client ?? `${src}/hooks.client`),
			hooksServer: this.resolveEntry(files.hooks.server ?? `${src}/hooks.server`),
			hooksUniversal: this.resolveEntry(files.hooks.universal ?? `${src}/hooks`),
			params: this.resolveEntry(files.params ?? `${src}/params`),
			serviceWorker: this.resolveEntry(files.serviceWorker ?? `${src}/service-worker`),
			alias: files.alias
		};
	}

	inRoutes(p: string): boolean {
		return p.startsWith(`${this.kit.routes}/`);
	}

	/** 배선: src/apps/**, 라우트 폴더, SvelteKit hooks 세 자리 */
	isWiring(p: string): boolean {
		if (!isCodeFile(p)) return false;
		const hooks = [this.kit.hooksClient, this.kit.hooksServer, this.kit.hooksUniversal];
		return p.startsWith('src/apps/') || this.inRoutes(p) || hooks.includes(p);
	}

	/** 브라우저 번들의 진입점(ADR-0021) */
	browserEntries(): string[] {
		const entries = new Set<string>();
		for (const p of this.code) {
			if (this.inRoutes(p) && isRouteEntry(posix.basename(p))) entries.add(p);
			if (p.startsWith('src/apps/player/')) entries.add(p);
		}
		for (const p of [this.kit.hooksClient, this.kit.hooksUniversal, this.kit.params, this.kit.serviceWorker]) {
			if (p !== null && isCodeFile(p)) entries.add(p);
		}
		if (this.files.has(SHELL_ENTRY)) entries.add(SHELL_ENTRY);
		return [...entries].sort();
	}

	// ---------- 파싱 ----------

	/** 정적 간선을 모으고, 디코딩한 이름이 require인 파일만 이름 풀이 대상으로 남긴다. */
	private scan(p: string): void {
		let text = this.files.get(p) ?? '';
		let source = text;
		let module: Span | undefined;
		const spans: Span[] = [];
		if (p.endsWith('.svelte')) {
			const ast = parseSvelte(text, { modern: true, filename: p });
			// 스크립트와 템플릿의 식을 TypeScript 로 읽는다. 템플릿의 import(), as, 삼항도 규칙이 본다.
			for (const script of [ast.module, ast.instance]) {
				const span = scriptSpan(script);
				if (span === null) continue;
				const part: Span = { start: span[0], end: span[1], kind: 'script' };
				// 같은 줄의 다음 식을 삼키지 않게 끝의 줄 주석만 닫는다. </script> 두 자리를
				// 빌리면 원래 줄·위치와 @ts-ignore 같은 주석 내용도 그대로 검사할 수 있다.
				const tail = ast.comments.find((c) => c.type === 'Line' && c.end === part.end);
				if (tail) {
					part.end += 2;
					text = text.slice(0, tail.start) + '/*' + tail.value.replaceAll('*/', '* ') + '*/' + text.slice(part.end);
				}
				if (script === ast.module) module = part;
				spans.push(part);
			}
			templateSpans(ast.fragment, spans);
			source = maskSvelte(text, spans);
			this.svelteTemplates.set(p, ast.fragment);
		}
		const kind = JS_MODULE.test(p) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
		const sf = ts.createSourceFile(this.abs(p), source, ts.ScriptTarget.Latest, true, kind);
		this.parsedFiles.set(p, sf);

		const edges: Edge[] = [];
		const computed: Computed[] = [];
		let needsBindings = false;
		const line = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
		const add = (spec: string, node: ts.Node): void => {
			edges.push({ from: p, spec, line: line(node), target: { kind: 'unresolved', reason: '' } });
			if (p.startsWith('src/') && importsCreateRequire(spec, node)) {
				computed.push({ line: line(node), kind: 'create-require' });
			}
		};
		/** import의 노드 종류별로 정적 경로 또는 해석하지 못한 이유를 기록한다. */
		const visit = (node: ts.Node): void => {
			if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === 'require') needsBindings = true;
			if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) {
				if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) add(node.moduleSpecifier.text, node);
				else computed.push({ line: line(node), kind: 'unknown' });
				if (hasResolutionMode(node.attributes)) computed.push({ line: line(node), kind: 'resolution-mode' });
			} else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
				// TypeScript 는 이 구문을 require 조건으로 푼다. 그래프는 import 조건으로 풀므로 구문 자체를 받지 않는다
				if (ts.isStringLiteralLike(node.moduleReference.expression)) add(node.moduleReference.expression.text, node);
				else computed.push({ line: line(node), kind: 'unknown' });
				computed.push({ line: line(node), kind: 'import-equals' });
			} else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
				// import(): 번들러가 따라가 묶으므로 그래프의 간선이다. CommonJS require() 는 scanRequires 가 본다.
				const arg = node.arguments[0];
				if (arg !== undefined && ts.isStringLiteralLike(arg)) add(arg.text, node);
				else computed.push({ line: line(node), kind: 'import' });
			} else if (ts.isCallExpression(node) && isGlobCall(node)) {
				const targets = globTargets(node, p, this.files.keys());
				if (!targets) computed.push({ line: line(node), kind: 'glob' });
				else for (const target of targets) {
					const relative = posix.relative(posix.dirname(p), target);
					add(relative.startsWith('../') ? relative : './' + relative, node);
				}
			} else if (ts.isImportTypeNode(node)) {
				if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
					add(node.argument.literal.text, node);
				} else computed.push({ line: line(node), kind: 'unknown' });
				if (hasResolutionMode(node.attributes)) computed.push({ line: line(node), kind: 'resolution-mode' });
			}
			ts.forEachChild(node, visit);
		};
		if (module && spans.length > 1) {
			/** 한 스크립트의 줄 주석이나 선언이 다른 스크립트에 섞이지 않도록 위치만 보존해 따로 읽는다. */
			const scope = (suffix: string, parts: Span[]): ts.SourceFile => {
				const name = this.abs(p) + suffix;
				const body = maskSvelte(text, parts) + '\nexport {};';
				return ts.createSourceFile(name, body, ts.ScriptTarget.Latest, true);
			};
			const outer = scope('.__module.ts', [module]);
			const inner = scope('.__instance.ts', spans.filter((part) => part !== module));
			visit(outer);
			visit(inner);
			if (needsBindings) this.requireFiles.set(p, { outer, inner });
		} else {
			visit(sf);
			if (needsBindings) this.requireFiles.set(p, null);
		}
		// 세 줄 슬래시 참조도 그 파일이 다른 파일이나 패키지의 선언을 끌어오는 길이다. lib 참조는 TypeScript 에 든 것이라 뺀다
		const reference = (ref: ts.FileReference, via: 'types' | 'path'): void => {
			const at = sf.getLineAndCharacterOfPosition(ref.pos).line + 1;
			edges.push({ from: p, spec: ref.fileName, line: at, target: { kind: 'unresolved', reason: '' }, via });
		};
		if (!p.endsWith('.svelte')) {
			for (const ref of sf.typeReferenceDirectives) {
				reference(ref, 'types');
				if (ref.resolutionMode !== undefined) {
					computed.push({ line: sf.getLineAndCharacterOfPosition(ref.pos).line + 1, kind: 'resolution-mode' });
				}
			}
			for (const ref of sf.referencedFiles) reference(ref, 'path');
		}
		this.edgeMap.set(p, edges);
		this.computedMap.set(p, computed);
	}

	/**
	 * CommonJS require. 번들러처럼 괄호·쉼표 식·타입 표기를 벗긴 callee 가 전역 require(또는 module·globalThis
	 * 같은 전역 값의 require 속성)이면 그 호출을 import 처럼 간선으로 넣는다. 그 파일에서 require 라는 이름을
	 * 새로 묶었으면(지역 함수, 변수, 매개변수, import) CommonJS 가 아니다. 이 구분은 타입 검사기의 이름 풀이로 한다.
	 * 전역 require 를 부르지 않고 값으로 넘기면(`const r = require`) 그래프가 따라가지 못하므로 따로 적는다.
	 */
	private scanRequires(p: string, sf: ts.SourceFile | undefined, outer?: ts.SourceFile): void {
		if (sf === undefined) throw new Error(`타입 프로그램에 없는 코드 파일이다: ${p}`);
		const checker = this.checker();
		const edges = this.edgeMap.get(p) ?? [];
		const computed = this.computedMap.get(p) ?? [];
		const line = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
		/** 실행 때 이 스크립트에 실제로 생기는 이름만 전역 require를 가린다. */
		const local = (symbol: ts.Symbol | undefined, scope: ts.SourceFile): boolean =>
			(symbol?.declarations ?? []).some((d) => d.getSourceFile() === scope && isBinding(d) && !isAmbient(d));
		/** 인스턴스에서 찾지 못한 이름은 모듈로 올려 찾는다. 반대 방향으로는 보지 않는다. */
		const isGlobal = (id: ts.Identifier): boolean => {
			const symbol = ts.isShorthandPropertyAssignment(id.parent)
				? checker.getShorthandAssignmentValueSymbol(id.parent)
				: checker.getSymbolAtLocation(id);
			if (local(symbol, sf)) return false;
			return !outer || !local(checker.resolveName(id.text, outer, ts.SymbolFlags.Value | ts.SymbolFlags.Alias, true), outer);
		};
		const isRequire = (node: ts.Node): boolean => {
			if (ts.isIdentifier(node)) return node.text === 'require' && !isNamePosition(node) && isGlobal(node);
			const holder = (expression: ts.Expression): boolean => {
				const inner = unwrapExpression(expression);
				return ts.isIdentifier(inner) && REQUIRE_HOLDERS.includes(inner.text) && isGlobal(inner);
			};
			if (ts.isPropertyAccessExpression(node)) return node.name.text === 'require' && holder(node.expression);
			if (ts.isElementAccessExpression(node)) {
				const key = node.argumentExpression;
				return ts.isStringLiteralLike(key) && key.text === 'require' && holder(node.expression);
			}
			return false;
		};
		const callees = new Set<ts.Node>();
		const visit = (node: ts.Node): void => {
			if (ts.isPartOfTypeNode(node)) return;
			if (ts.isCallExpression(node)) {
				const callee = unwrapExpression(node.expression);
				if (isRequire(callee)) {
					callees.add(callee);
					const arg = node.arguments[0];
					if (arg !== undefined && ts.isStringLiteralLike(arg)) {
						edges.push({
							from: p,
							spec: arg.text,
							line: line(node),
							target: { kind: 'unresolved', reason: '' },
							via: 'require'
						});
						if (p.startsWith('src/') && importsCreateRequire(arg.text, node)) {
							computed.push({ line: line(node), kind: 'create-require' });
						}
					} else {
						computed.push({ line: line(node), kind: 'require' });
					}
				}
			} else if (!callees.has(node) && isRequire(node) && !isTypeofOperand(node)) {
				computed.push({ line: line(node), kind: 'require-value' });
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
		this.edgeMap.set(p, edges);
		this.computedMap.set(p, [...computed].sort((x, y) => x.line - y.line));
	}

	/** 그 파일의 TypeScript 구문 트리. .svelte 는 스크립트만 남긴 것이다. */
	parsed(p: string): ts.SourceFile {
		const sf = this.parsedFiles.get(p);
		if (sf === undefined) throw new Error(`코드 파일이 아니다: ${p}`);
		return sf;
	}

	svelteTemplate(p: string): unknown {
		return this.svelteTemplates.get(p);
	}

	edges(p: string): Edge[] {
		return this.edgeMap.get(p) ?? [];
	}

	/** 계산한 주소의 import()·require() 와 값으로 넘긴 require. 파일 안의 순서대로다. */
	computedImports(p: string): Computed[] {
		return this.computedMap.get(p) ?? [];
	}

	// ---------- 모듈 해석 ----------

	private resolve(edge: Edge): Target {
		const target = this.resolveEdge(edge);
		// 그래프가 읽지 못하는 모듈에서 경로가 끊기지 않도록 실패로 둔다
		if (target.kind === 'repo' && UNSUPPORTED_MODULE.test(target.path)) {
			return { kind: 'unresolved', reason: '아키텍처 시험이 읽지 못하는 모듈' };
		}
		return target;
	}

	private resolveEdge(edge: Edge): Target {
		const { from, spec } = edge;
		if (edge.via === 'path') {
			// path 참조는 그 파일의 폴더를 기준으로 한 경로다. `./` 없이 적어도 같다
			const relative = spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/') ? spec : `./${spec}`;
			return this.resolveSpec(from, relative, 'import');
		}
		if (edge.via === 'types') return this.resolveTypesReference(from, spec);
		return this.resolveSpec(from, spec, edge.via === 'require' ? 'require' : 'import');
	}

	/** types 참조는 패키지 이름이다. 그 이름의 패키지가 없으면 TypeScript 처럼 타입 패키지(@types)를 찾는다. */
	private resolveTypesReference(from: string, name: string): Target {
		const target = this.resolveSpec(from, name, 'import');
		if (target.kind !== 'unresolved') return target;
		const found = ts.resolveTypeReferenceDirective(name, this.abs(from), options(), this.host);
		const file = found.resolvedTypeReferenceDirective?.resolvedFileName;
		if (file === undefined || !this.isReal(file)) return target;
		return { kind: 'package', name: found.resolvedTypeReferenceDirective?.packageId?.name ?? packageName(name) };
	}

	/**
	 * 리포 안의 대상 하나. 적힌 이름 그대로의 파일만 받는다. `./a.values` 처럼 확장자를 붙여야 있는 파일도 실패다.
	 * CLI 가 만든 부품(src/hub-ui/ui/**)이 적은 import 만은 번들러처럼 `.js` 를 `.ts` 로 바꾸거나 확장자·`index` 를
	 * 붙여 찾는다. 그래도 그래프는 실제 파일로 잇고, 붙일 길이 둘 이상이면 어느 파일인지 말할 수 없어 실패다.
	 */
	private resolveFile(from: string, target: string, spec: string, what: string): Target {
		const unresolved = (reason: string): Target => ({ kind: 'unresolved', reason });
		if (this.files.has(target)) return { kind: 'repo', path: target };
		if (isGeneratedUi(from)) {
			const candidates = [
				...(target.endsWith('.js') ? [`${target.slice(0, -'.js'.length)}.ts`] : []),
				...['.ts', '.js', '.svelte', '/index.ts', '/index.js'].map((ext) => target + ext)
			].filter((candidate) => this.files.has(candidate));
			const [only] = candidates;
			if (only !== undefined && candidates.length === 1) return { kind: 'repo', path: only };
			if (candidates.length > 1) return unresolved(`확장자를 붙일 길이 여럿이다(${candidates.join(', ')})`);
		}
		if (target.endsWith('.js') && this.files.has(`${target.slice(0, -'.js'.length)}.ts`)) {
			return unresolved(`.ts 파일을 .js 로 적은 ${what}`);
		}
		const withExt = ['.ts', '.js', '.svelte'].some((ext) => this.files.has(target + ext));
		return unresolved(posix.extname(spec) === '' || withExt ? `확장자가 없는 ${what}` : '없는 파일');
	}

	/**
	 * `sveltekit({ alias })` 에 적은 이름이면 그 경로의 리포 파일로 푼다. 적지 않은 이름은 null 이다.
	 * 플레이어 쪽 파일은 별칭이 없는 빌드에서도 컴파일되므로, 그 파일에 적힌 별칭은 풀리지 않는 것으로 본다.
	 */
	private resolveKitAlias(from: string, spec: string): Target | null {
		for (const [name, dir] of this.kit.alias) {
			if (spec !== name && !spec.startsWith(`${name}/`)) continue;
			if (isPlayerSide(from)) {
				return { kind: 'unresolved', reason: `플레이어 쪽 파일은 ${name} 별칭이 없는 빌드에서도 컴파일된다. 상대 경로로 적는다` };
			}
			const target = posix.normalize(posix.join(dir, spec.slice(name.length)));
			if (target === '..' || target.startsWith('../')) return { kind: 'unresolved', reason: '별칭이 리포 밖을 가리킨다' };
			return this.resolveFile(from, target, spec, '별칭 경로');
		}
		return null;
	}

	private resolveSpec(from: string, spec: string, how: How): Target {
		const unresolved = (reason: string): Target => ({ kind: 'unresolved', reason });
		if (spec.startsWith('./') || spec.startsWith('../')) {
			// 라우트의 ./$types 는 svelte-kit sync 가 라우트마다 만든다
			if (spec === './$types' && this.inRoutes(from)) return { kind: 'kit', name: spec };
			const target = posix.normalize(posix.join(posix.dirname(from), spec));
			return this.resolveFile(from, target, spec, '상대 경로');
		}
		if (spec.startsWith('/')) return unresolved('절대 경로');
		if (spec.startsWith('$app/') || spec.startsWith('$env/')) return this.resolveKit(from, spec);
		const aliased = this.resolveKitAlias(from, spec);
		if (aliased !== null) return aliased;
		if (isBuiltin(spec)) return { kind: 'builtin', name: spec };
		if (spec.startsWith('#')) return this.resolveAlias(from, spec, how);
		// 패키지 이름은 소문자다. 대문자를 섞은 이름은 대소문자를 가리지 않는 파일 시스템에서만 같은 패키지로 풀리고,
		// 규칙이 이름으로 알아보는 패키지(svelte, 작업 공간 패키지)를 비켜 간다
		const name = packageName(spec);
		if (name !== name.toLowerCase()) return unresolved('패키지 이름에 대문자가 있다');
		const workspace = this.resolveWorkspace(from, spec, how);
		if (workspace !== null) return workspace;
		// 이 리포의 작업 공간 패키지는 모두 이 이름 공간에 있다. 목록에서 찾지 못한 것을 바깥 패키지로 넘기지 않는다
		if (name.startsWith(WORKSPACE_SCOPE)) {
			return unresolved('pnpm-workspace.yaml 의 목록에서 찾지 못한 작업 공간 패키지');
		}
		return this.resolvePackage(from, spec);
	}

	/** TypeScript 가 그 이름에서 보는 파일. require() 로 부른 이름은 TypeScript 도 require 조건으로 푼다 */
	private tsResolve(from: string, spec: string, how: How = 'import'): string | null {
		const mode = how === 'require' ? ts.ModuleKind.CommonJS : undefined;
		const resolved = ts.resolveModuleName(spec, this.abs(from), options(), this.host, undefined, undefined, mode).resolvedModule;
		return resolved === undefined ? null : resolved.resolvedFileName;
	}

	/**
	 * 실행 때의 대상(full)을 TypeScript 도 보는지 견준다. import 로 부른 간선은 import 조건의 풀이와,
	 * require() 로 부른 간선은 두 조건의 풀이 모두와 견준다(실행 환경을 두 조건 모두에서 푸는 것과 같다).
	 */
	private sameForTypes(from: string, spec: string, how: How, full: string): Target {
		const modes: How[] = how === 'require' ? ['import', 'require'] : ['import'];
		for (const mode of modes) {
			const seen = this.tsResolve(from, spec, mode);
			// TypeScript 는 .svelte 를 풀지 못한다. 그 밖의 파일을 풀지 못했다면 TypeScript 가 다른 것을 보고 있다
			if (seen === null && full.endsWith('.svelte')) continue;
			if (seen === null || this.isReal(seen) || this.rel(seen) !== full) return { kind: 'unresolved', reason: SPLIT_BY_TYPES };
		}
		return { kind: 'repo', path: full };
	}

	/**
	 * `#이름` 을 부른 파일에서 가장 가까운 package.json 의 imports 로 푼다(Node 는 그 package.json 하나만 본다).
	 * 그 구문이 풀리는 실행 환경마다 답이 같고, TypeScript 가 보는 대상까지 같을 때만 푼다.
	 */
	private resolveAlias(from: string, spec: string, how: How): Target {
		const unresolved = (reason: string): Target => ({ kind: 'unresolved', reason });
		const fail = unresolved('package.json 의 imports 로 풀리지 않는다');
		let dir = posix.dirname(from);
		let text = this.files.get(dir === '.' ? 'package.json' : `${dir}/package.json`);
		while (text === undefined && dir !== '.') {
			dir = posix.dirname(dir);
			text = this.files.get(dir === '.' ? 'package.json' : `${dir}/package.json`);
		}
		if (text === undefined) return fail;
		const pkg: unknown = JSON.parse(text);
		const found = importsEverywhere(isObject(pkg) ? pkg.imports : undefined, spec, how);
		if (found.kind === 'split') return unresolved(SPLIT_BY_ENVIRONMENT);
		if (found.kind === 'invalid') return unresolved(`imports 를 Node 와 같게 풀 수 없다(${found.reason})`);
		if (found.kind === 'package') return unresolved('imports 가 다른 패키지를 가리킨다. 그 패키지 이름으로 import한다');
		if (found.kind === 'none') return fail;
		const full = posix.normalize(posix.join(dir === '.' ? '' : dir, found.target));
		if (!this.files.has(full)) return fail;
		return this.sameForTypes(from, spec, how, full);
	}

	/** pnpm-workspace.yaml 이 적은 작업 공간 패키지의 이름과 폴더 */
	private workspace(): Map<string, string> {
		if (this.workspaceValue !== undefined) return this.workspaceValue;
		const map = new Map<string, string>();
		const yamlPath = path.join(REPO_ROOT, 'pnpm-workspace.yaml');
		const yaml =
			this.files.get('pnpm-workspace.yaml') ?? (existsSync(yamlPath) ? readFileSync(yamlPath, 'utf8') : '');
		const patterns = [...yaml.matchAll(/^\s*-\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map((m) => m[1] ?? '');
		const dirs = patterns.flatMap((pattern) =>
			pattern.endsWith('/*') ? this.childDirs(pattern.slice(0, -2)) : [pattern.replace(/\/$/, '')]
		);
		for (const dir of dirs) {
			const text = this.files.get(`${dir}/package.json`);
			if (text === undefined) continue;
			const pkg: unknown = JSON.parse(text);
			if (isObject(pkg) && typeof pkg.name === 'string') map.set(pkg.name, dir);
		}
		this.workspaceValue = map;
		return map;
	}

	/**
	 * 작업 공간 패키지는 pnpm-workspace.yaml 이 적은 폴더의 package.json 으로 푼다.
	 * 그 구문이 풀리는 실행 환경마다 답이 같고, TypeScript 가 보는 대상까지 같을 때만 푼다(`#` 별칭과 같다).
	 */
	private resolveWorkspace(from: string, spec: string, how: How): Target | null {
		for (const [name, dir] of this.workspace()) {
			if (spec !== name && !spec.startsWith(`${name}/`)) continue;
			const unresolved = (reason: string): Target => ({ kind: 'unresolved', reason });
			const fail = unresolved('작업 공간 패키지의 파일로 풀리지 않는다');
			const sub = spec.slice(name.length);
			const pkg: unknown = JSON.parse(this.files.get(`${dir}/package.json`) ?? '{}');
			let target: string;
			if (isObject(pkg) && pkg.exports !== undefined) {
				// 리포 안의 파일로 풀리는 패키지는 어느 환경에서 풀어도 같은 파일이어야 그래프가 하나다
				const found = exportsEverywhere(pkg.exports, `.${sub}`, how);
				if (found.kind === 'split') return unresolved(SPLIT_BY_ENVIRONMENT);
				if (found.kind === 'invalid') return unresolved(`exports 를 Node 와 같게 풀 수 없다(${found.reason})`);
				if (found.kind !== 'file') return fail;
				target = found.target;
			} else if (sub === '') {
				const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
				const main = isObject(pkg) ? (text(pkg.types) ?? text(pkg.main)) : null;
				target = main ?? (this.files.has(`${dir}/index.ts`) ? './index.ts' : './index.js');
			} else {
				target = `.${sub}`;
			}
			const full = posix.normalize(posix.join(dir, target));
			if (!this.files.has(full)) return fail;
			return this.sameForTypes(from, spec, how, full);
		}
		return null;
	}

	private resolvePackage(from: string, spec: string): Target {
		const name = packageName(spec);
		const resolved = this.tsResolve(from, spec);
		if (resolved !== null && this.isReal(resolved)) return { kind: 'package', name };
		// 타입을 싣지 않은 패키지나 .svelte 하위 경로: 설치된 패키지가 그 하위 경로를 내주는지 직접 본다
		const dir = path.join(REPO_ROOT, 'node_modules', name);
		const pkgPath = path.join(dir, 'package.json');
		if (!existsSync(pkgPath)) return { kind: 'unresolved', reason: '설치되지 않은 패키지' };
		const sub = spec.slice(name.length);
		if (sub === '') return { kind: 'package', name };
		const missing: Target = { kind: 'unresolved', reason: '패키지가 내주지 않는 하위 경로' };
		const pkg: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
		if (isObject(pkg) && pkg.exports !== undefined) {
			// 바깥 패키지는 대상 파일이 아니라 그 하위 경로를 내주는지만 본다. 어느 한 환경에서 풀리면 내주는 것이다
			const exports = pkg.exports;
			const answers = ENVIRONMENTS.import.map((conditions) => resolveExports(exports, `.${sub}`, conditions));
			const exported = answers.some((answer) => answer.kind === 'file' && existsSync(path.join(dir, answer.target)));
			return exported ? { kind: 'package', name } : missing;
		}
		const file = path.join(dir, sub);
		const candidates = [file, `${file}.js`, path.join(file, 'index.js')];
		return candidates.some((c) => existsSync(c) && statSync(c).isFile()) ? { kind: 'package', name } : missing;
	}

	private resolveKit(from: string, spec: string): Target {
		const resolved = this.tsResolve(from, spec);
		if (resolved !== null && isKitSource(resolved)) return { kind: 'kit', name: spec };
		if (this.kitModules().has(spec)) return { kind: 'kit', name: spec };
		return { kind: 'unresolved', reason: 'SvelteKit 이 내주지 않는 이름' };
	}

	/** 설치된 @sveltejs/kit 이나 svelte-kit sync 의 산출물이 선언한 ambient 모듈 이름 */
	private kitModules(): Set<string> {
		if (this.kitNames !== undefined) return this.kitNames;
		const names = new Set<string>();
		for (const symbol of this.checker().getAmbientModules()) {
			const declarations = symbol.declarations ?? [];
			if (declarations.some((d) => isKitSource(d.getSourceFile().fileName))) {
				names.add(symbol.getName().replace(/^["']|["']$/g, ''));
			}
		}
		this.kitNames = names;
		return names;
	}

	// ---------- 타입 검사기 ----------

	/** 리포와 Svelte의 가상 스크립트를 한 번만 바인딩한다. */
	program(): ts.Program {
		if (this.programValue !== undefined) return this.programValue;
		const opts = options();
		const base = ts.createCompilerHost(opts, true);
		const scopes = new Map<string, ts.SourceFile>();
		for (const pair of this.requireFiles.values()) {
			if (!pair) continue;
			for (const sf of [pair.outer, pair.inner]) scopes.set(sf.fileName, sf);
		}
		const host: ts.CompilerHost = {
			...base,
			fileExists: (abs) =>
				scopes.has(abs) || (abs.endsWith(SVELTE_SCRIPT) ? this.svelteOf(abs) !== null : this.host.fileExists(abs)),
			readFile: this.host.readFile,
			directoryExists: this.host.directoryExists,
			getDirectories: this.host.getDirectories,
			realpath: this.host.realpath,
			getCurrentDirectory: () => REPO_ROOT,
			getSourceFile: (fileName, language) => {
				const scope = scopes.get(fileName);
				if (scope) return scope;
				const svelte = this.svelteOf(fileName);
				if (svelte !== null) return ts.createSourceFile(fileName, this.parsed(svelte).text, language, true);
				if (!this.isReal(fileName)) {
					const text = this.files.get(this.rel(fileName));
					return text === undefined ? undefined : ts.createSourceFile(fileName, text, language, true);
				}
				if (!realSourceFiles.has(fileName)) realSourceFiles.set(fileName, base.getSourceFile(fileName, language));
				return realSourceFiles.get(fileName);
			}
		};
		const roots = [...this.files.keys()]
			.filter((p) => isCodeFile(p) || p.endsWith('.d.ts'))
			.map((p) => this.programName(p));
		this.programValue = ts.createProgram([...roots, ...scopes.keys()], opts, host);
		return this.programValue;
	}

	checker(): ts.TypeChecker {
		return this.program().getTypeChecker();
	}

	// .svelte 는 스크립트와 템플릿 식만 남긴 가상 .ts 파일로 프로그램에 넣는다
	private programName(p: string): string {
		return p.endsWith('.svelte') ? this.abs(p) + SVELTE_SCRIPT : this.abs(p);
	}

	private svelteOf(fileName: string): string | null {
		if (!fileName.endsWith(SVELTE_SCRIPT)) return null;
		const p = this.rel(fileName.slice(0, -SVELTE_SCRIPT.length));
		return p.endsWith('.svelte') && this.parsedFiles.has(p) ? p : null;
	}

	/**
	 * 가상 트리의 .ts·.js 파일에 나는 TypeScript 진단. .svelte 의 가상 파일은 템플릿 식을 문장으로 떼어 놓아
	 * 마크업의 문맥(컴포넌트 이름, each 의 변수)을 모르므로 빼고, svelte-check 의 몫으로 둔다.
	 */
	typeErrors(): { path: string; line: number; code: number; message: string }[] {
		const program = this.program();
		return program.getSourceFiles().flatMap((sf) => {
			const p = this.pathOf(sf);
			if (p === null || p.endsWith('.svelte')) return [];
			return [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)].map((d) => ({
				path: p,
				line: sf.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
				code: d.code,
				message: ts.flattenDiagnosticMessageText(d.messageText, ' ')
			}));
		});
	}

	/** 프로그램 안의 그 파일. .svelte 는 스크립트와 템플릿 식을 담은 가상 파일이다. */
	programFile(p: string): ts.SourceFile | undefined {
		return this.program().getSourceFile(this.programName(p));
	}

	/** 프로그램의 SourceFile 이 가상 트리의 어느 파일인지 */
	pathOf(sf: ts.SourceFile): string | null {
		if (this.isReal(sf.fileName)) return null;
		return this.svelteOf(sf.fileName) ?? this.rel(sf.fileName);
	}
}

const packageNeedsCache = new Map<string, boolean>();

/**
 * 설치된 패키지가 제 package.json 의 dependencies·peerDependencies 에 그 의존성을 적었는가.
 * 한 단계만 본다. 의존성의 의존성까지 따라가지는 않는다.
 */
export const packageNeeds = (name: string, dependency: string): boolean => {
	const key = `${name}\n${dependency}`;
	const known = packageNeedsCache.get(key);
	if (known !== undefined) return known;
	const pkgPath = path.join(REPO_ROOT, 'node_modules', name, 'package.json');
	let needs = false;
	if (existsSync(pkgPath)) {
		const pkg: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
		const lists = isObject(pkg) ? [pkg.dependencies, pkg.peerDependencies] : [];
		needs = lists.some((list) => isObject(list) && Object.hasOwn(list, dependency));
	}
	packageNeedsCache.set(key, needs);
	return needs;
};

const isKitSource = (fileName: string): boolean => {
	const normalized = fileName.split(path.sep).join('/');
	const root = REPO_ROOT.split(path.sep).join('/');
	return (
		normalized.includes('/node_modules/@sveltejs/kit/') ||
		normalized.startsWith(`${root}/node_modules/$app/`) ||
		normalized.startsWith(`${root}/.svelte-kit/`)
	);
};

const analyses = new WeakMap<SourceFile[], Analysis>();

/** 같은 목록에 규칙 여럿을 돌릴 때 그래프와 타입 검사기를 한 번만 만든다 */
export const analyze = (files: SourceFile[]): Analysis => {
	let analysis = analyses.get(files);
	if (analysis === undefined) {
		analysis = new Analysis(files);
		analyses.set(files, analysis);
	}
	return analysis;
};
