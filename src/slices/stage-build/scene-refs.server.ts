/**
 * 장면 파일이 다른 파일을 부르는 자리를 찾아 고친다. 장면을 다른 폴더로 꺼낼 때 쓴다. 코드는 구문 나무에서, CSS 는 선언에서 찾으므로 주석과
 * 글 속의 경로는 건드리지 않는다. typescript 와 svelte/compiler 는 쓸 때 불러온다.
 */
import type * as Ts from 'typescript';
import {
	CODE_FILE, declaredId, eachEsNode, exportedScene, isEsNode, loadCompilers, scriptKind
} from './scene-source.server.ts';
import { composesSource, importSource, valueRefs } from './style-refs.server.ts';

/** css 면 ./ 없이 적은 이름도 그 파일 옆의 파일이다 */
export type SceneRef = { spec: string; css: boolean };
type Edit = { start: number; end: number; text: string };
type Place = { spec: string; at: number; end: number; edit: (spec: string) => Edit };
export type SceneRefs = {
	refs: SceneRef[];
	/** 빌드가 여러 파일로 펼치는 꼴. 어느 파일인지 하나로 정해지지 않아 고치지 않는다 */
	patterns: string[];
	rewrite(to: (ref: SceneRef) => string): string;
};

const edited = (text: string, edits: readonly Edit[]): string =>
	edits.toSorted((a, b) => b.start - a.start).reduce((out, { start, end, text }) => out.slice(0, start) + text + out.slice(end), text);

/** 따옴표를 뺀 자리의 글만 바꾼다 */
const literal = (text: string, start: number, end: number, spec: string): Place => {
	const quote = text[start] ?? "'";
	return {
		spec, at: start, end,
		edit: (to) => ({ start, end, text: quote + to.replaceAll('\\', '\\\\').replaceAll(quote, '\\' + quote) + quote })
	};
};

type Found = { places: Place[]; patterns: { pattern: string; at: number }[] };
/** base는 ./ 없이 적어도 그 파일 옆의 폴더다 */
const relativeTo = (base: string, pattern: string): string => base === '.' || pattern.startsWith('/') ? pattern :
	(/^\.{0,2}\//.test(base + '/') ? '' : './') + base.replace(/\/$/, '') + '/' + pattern.replace(/^\.\//, '');

function codeRefs(ts: typeof Ts, path: string, text: string): Found {
	const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(ts, path));
	const found: Found = { places: [], patterns: [] };
	const add = (node: Ts.Node | undefined) => {
		if (!node) return;
		if (ts.isStringLiteralLike(node)) found.places.push(literal(text, node.getStart(file), node.end, node.text));
		else if (ts.isTemplateExpression(node)) {
			found.patterns.push({ at: node.getStart(file), pattern: node.head.text + node.templateSpans.map((part) => '*' + part.literal.text).join('') });
		}
	};
	const isMeta = (node: Ts.Node) => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
	const visit = (node: Ts.Node): void => {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
		else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal);
		else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0]);
		else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
			const base = node.arguments?.[1];
			if (base && ts.isPropertyAccessExpression(base) && base.name.text === 'url' && isMeta(base.expression)) add(node.arguments?.[0]);
		} else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'glob' &&
			isMeta(node.expression.expression)) {
			const [first, options] = node.arguments;
			const base = options && ts.isObjectLiteralExpression(options) ? options.properties.find((prop) =>
				ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) && prop.name.text === 'base') : undefined;
			const from = base && ts.isPropertyAssignment(base) && ts.isStringLiteralLike(base.initializer) ? base.initializer.text : '.';
			for (const item of first && ts.isArrayLiteralExpression(first) ? first.elements : [first]) {
				if (item && ts.isStringLiteralLike(item) && !item.text.startsWith('!')) {
					found.patterns.push({ at: item.getStart(file), pattern: relativeTo(from, item.text) });
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(file);
	return found;
}

/** 값에서 그 주소만 바꾼다. 앞부분이 같은 다른 이름은 두고, 고친 주소를 다시 고치지 않게 한 번에 훑는다 */
function replaceRefs(value: string, refs: readonly string[], to: (spec: string) => string): string {
	const names = refs.toSorted((a, b) => b.length - a.length).map((ref) => RegExp.escape(ref));
	return value.replace(new RegExp(`(?<=^|[\\s'"(,])(?:${names.join('|')})(?=[\\s'"),]|$)`, 'g'), (ref) => to(ref));
}

type Sheet = { specs: string[]; rewrite: (to: (spec: string) => string) => string };
const OUTER = /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i;

/** 부르는 자리가 바뀐 선언만 다시 쓴다. 읽지 못하는 글이면 던진다 */
async function sheetRefs(css: string): Promise<Sheet> {
	const { parse } = await import('postcss');
	const sheet = parse(css);
	const places: { refs: string[]; read: () => string; write: (value: string) => void }[] = [];
	sheet.walk((node) => {
		const place = node.type === 'atrule' && node.name.toLowerCase() === 'import' ?
			{ refs: [importSource(node.params)], read: () => node.params, write: (value: string) => { node.params = value; } } :
			node.type === 'decl' ? {
				refs: /^compose(?:s|-with)$/i.test(node.prop) ? [composesSource(node.value)] : valueRefs(node.value),
				read: () => node.value, write: (value: string) => { node.value = value; }
			} : null;
		const refs = place?.refs.filter((ref): ref is string => ref !== null && !OUTER.test(ref)) ?? [];
		if (place && refs.length) places.push({ ...place, refs });
	});
	return {
		specs: places.flatMap(({ refs }) => refs),
		rewrite: (to) => {
			let same = true;
			for (const { refs, read, write } of places) {
				const next = replaceRefs(read(), refs, to);
				if (next === read()) continue;
				same = false;
				write(next);
			}
			return same ? css : sheet.toString();
		}
	};
}

const CALLS = new Set(['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression', 'TSImportType', 'NewExpression', 'CallExpression']);

/** 스크립트와 마크업의 식에서 부르는 마디를 찾아, 그 글만 코드 파일과 같은 규칙으로 읽는다 */
function markupRefs(ts: typeof Ts, root: unknown, text: string): Found {
	const places = new Map<number, Place>();
	const patterns = new Map<number, string>();
	eachEsNode(root, (node) => {
		const { type, start, end } = node;
		if (!CALLS.has(type) || typeof start !== 'number' || typeof end !== 'number') return;
		if (type.startsWith('Export') && !isEsNode(node.source)) return;
		const found = codeRefs(ts, 'part.ts', text.slice(start, end));
		for (const { spec, at, end } of found.places) places.set(start + at, literal(text, start + at, start + end, spec));
		for (const { pattern, at } of found.patterns) patterns.set(start + at, pattern);
	});
	return { places: [...places.values()], patterns: [...patterns].map(([at, pattern]) => ({ pattern, at })) };
}

export const isSheet = (path: string): boolean => /\.p?css$/i.test(path);
/** 다른 파일을 부를 수 있는 꼴인지. 그림과 자료 파일은 글로 읽지 않는다 */
export const mayRefer = (path: string): boolean => isSheet(path) || CODE_FILE.test(path);

/** 다른 파일을 부를 수 없는 꼴이면 null이다. 글을 읽지 못하면 그 까닭을 준다 */
export async function readSceneRefs(path: string, text: string): Promise<SceneRefs | { problem: string } | null> {
	if (!mayRefer(path)) return null;
	const css = isSheet(path);
	try {
		const { ts, parse } = await loadCompilers();
		let found: Found = { places: [], patterns: [] };
		let part: { start: number; end: number } | null = css ? { start: 0, end: text.length } : null;
		if (path.endsWith('.svelte')) {
			const root = parse(text, { modern: true, filename: path });
			found = markupRefs(ts, root, text);
			part = root.css && root.css.content;
		} else if (!css) found = codeRefs(ts, path, text);
		const sheet = part && await sheetRefs(text.slice(part.start, part.end));
		return {
			refs: [...found.places.map(({ spec }) => ({ spec, css: false })), ...(sheet?.specs ?? []).map((spec) => ({ spec, css: true }))],
			patterns: found.patterns.map(({ pattern }) => pattern),
			rewrite: (to) => edited(text, [
				...found.places.flatMap(({ spec, edit }) => {
					const next = to({ spec, css: false });
					return next === spec ? [] : [edit(next)];
				}),
				...(part && sheet ? [{ ...part, text: sheet.rewrite((spec) => to({ spec, css: true })) }] : [])
			])
		};
	} catch (error) {
		return { problem: error instanceof Error ? error.message : String(error) };
	}
}

/** scene.ts의 id를 바꾸고, 변형의 이름이면 variantOf를 맞춘다. 선언을 읽을 수 없으면 null이다 */
export async function renameScene(text: string, id: string): Promise<string | null> {
	const { ts } = await loadCompilers();
	const file = ts.createSourceFile('scene.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const scene = declaredId(ts, text) === null ? null : exportedScene(ts, file);
	if (!scene) return null;
	const props = scene.properties;
	const at = (name: string) => props.findLastIndex((prop) => prop.name && !ts.isComputedPropertyName(prop.name) && prop.name.text === name);
	const named = props[at('id')];
	if (!named || !ts.isPropertyAssignment(named)) return null;
	const edits: Edit[] = [literal(text, named.initializer.getStart(file), named.initializer.end, '').edit(id)];
	const [base = '', variant] = id.split('--');
	const spread = props.some((prop) => ts.isSpreadAssignment(prop));
	const line = variant !== undefined ? `variantOf: '${base}'` : spread ? 'variantOf: undefined' : null;
	const old = at('variantOf');
	const prop = props[old];
	if (prop && line !== null) edits.push({ start: prop.getStart(file), end: prop.end, text: line });
	else if (prop) {
		const next = props[old + 1];
		const before = props[old - 1];
		edits.push(next ? { start: prop.getStart(file), end: next.getStart(file), text: '' } : { start: before?.end ?? prop.getStart(file), end: prop.end, text: '' });
	} else if (line !== null) {
		const lead = /\n[ \t]*$/.exec(text.slice(0, named.getStart(file)))?.[0] ?? ' ';
		edits.push({ start: named.end, end: named.end, text: ',' + lead + line });
	}
	return edited(text, edits);
}
