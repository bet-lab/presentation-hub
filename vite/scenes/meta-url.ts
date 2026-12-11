import { readFileSync } from 'node:fs';
import { parse as parseSvelte } from 'svelte/compiler';
import { parseSync } from 'vite';
import { assetRefusal, type HashResolves } from './asset-ref.ts';

// 장면 코드의 new URL(<주소>, import.meta.url) 을 그 장면 폴더 안으로 묶는다(7.2절).
// Vite 의 asset-import-meta-url·worker-import-meta-url 플러그인은 이 주소를 제 해석기로 풀어 파일을
// 굽기 결과에 넣는다(작은 파일은 data: 로 코드 안에). 그래서 Vite 가 손대기 전에 구문 나무에서 찾아 본다.
// 첫 인자가 글자 그대로가 아니면 확인할 수 없으므로 거절한다.
// import.meta.glob 은 패턴과 옵션을 가리지 않고 거절한다. Vite 는 키만 쓰는 꼴을 import 없이 찾은 파일 이름의 글자로
// 바꾸므로, 그 이름은 resolveId 의 검사를 거치지 않고 장면 뿌리 밖의 파일 이름까지 코드에 남는다.

export type MetaUrlRefusal = { ref: string; why: string };

type Node = { type: string; start: number; end: number; [key: string]: unknown };

const NOT_LITERAL = 'new URL(…, import.meta.url) 의 첫 인자가 글자 그대로가 아니라 확인할 수 없다';
const NO_GLOB = '장면은 import.meta.glob 을 쓰지 않는다. 찾은 파일의 이름은 import 검사를 거치지 않는다';
// 감싸기만 하는 식(괄호, 타입 단언, ?.)은 벗겨서 본다.
const WRAPPERS = new Set(['ParenthesizedExpression', 'ChainExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression']);

// 장면 파일 하나를 본다. .svelte 는 다른 플러그인이 먼저 컴파일했을 수 있으므로 원본을 Svelte 로 읽는다. 원본은
// 장면 플러그인의 load 가 읽어 컴파일러에 넘긴 글(svelteSource)이고, 없으면 디스크에서 읽는다.
// 읽을 수 없는 코드는 넘긴다(같은 파서를 쓰는 Vite·Svelte 가 그 오류를 낸다).
export async function metaUrlRefusal(
	code: string,
	file: string,
	folder: string,
	hashResolves: HashResolves,
	svelteSource?: string
): Promise<MetaUrlRefusal | null> {
	const source = file.endsWith('.svelte') ? (svelteSource ?? readFileSync(file, 'utf8')) : code;
	// import.meta 의 meta 는 이스케이프로 쓸 수 없다. 없으면 볼 것이 없다.
	if (!source.includes('meta')) return null;
	const root = parse(source, file);
	if (!root) return null;
	const found: Node[] = [];
	const globs: Node[] = [];
	const globCallees = new Set<Node>();
	walk(root, (n) => {
		if (n.type === 'NewExpression' && isUrlWithMetaBase(n)) found.push(n);
		// 부르는 꼴이면 부른 식 전체를 알린다. 이 식이 먼저 돌므로 그 안의 import.meta.glob 은 다시 세지 않는다.
		if (n.type === 'CallExpression' && isImportMetaGlob(n['callee'] as Node)) {
			globs.push(n);
			globCallees.add(unwrap(n['callee'] as Node));
		} else if (n.type === 'MemberExpression' && isImportMetaGlob(n) && !globCallees.has(n)) globs.push(n);
	});
	if (globs[0]) return { ref: source.slice(globs[0].start, globs[0].end), why: NO_GLOB };
	for (const n of found) {
		const ref = source.slice(n.start, n.end);
		const values = literalValues((n['arguments'] as Node[])[0]!, source);
		if (!values) return { ref, why: NOT_LITERAL };
		for (const v of values) {
			const why = await assetRefusal('meta-url', v, file, folder, hashResolves);
			if (why) return { ref, why };
		}
	}
	return null;
}

function parse(source: string, file: string): unknown {
	if (file.endsWith('.svelte')) {
		try {
			return parseSvelte(source, { modern: true, filename: file });
		} catch {
			return null;
		}
	}
	const result = parseSync(file, source, { preserveParens: false });
	return result.errors.length ? null : result.program;
}

// new URL(<x>, import.meta.url, …)
function isUrlWithMetaBase(n: Node): boolean {
	const callee = n['callee'] as Node;
	const args = n['arguments'] as Node[];
	return callee.type === 'Identifier' && callee['name'] === 'URL' && args.length >= 2 && isImportMetaUrl(args[1]!);
}

function isImportMetaUrl(node: Node): boolean {
	const n = unwrap(node);
	if (n.type !== 'MemberExpression') return false;
	const object = unwrap(n['object'] as Node);
	const property = n['property'] as Node;
	const isUrl = n['computed'] ? property.type === 'Literal' && property['value'] === 'url' : property['name'] === 'url';
	return isUrl && object.type === 'MetaProperty' && (object['meta'] as Node)['name'] === 'import';
}

// import.meta.glob(import.meta['glob'] 도 본다). 이름은 glob 하나다. glob 으로 시작하기만 하는 다른 이름
// (import.meta.globalSettings 등)은 Vite 의 glob 플러그인이 건드리지 않는다.
function isImportMetaGlob(node: Node): boolean {
	const n = unwrap(node);
	if (n.type !== 'MemberExpression') return false;
	const object = unwrap(n['object'] as Node);
	const property = n['property'] as Node;
	const name = n['computed'] ? (property.type === 'Literal' ? property['value'] : null) : property['name'];
	return name === 'glob' && object.type === 'MetaProperty' && (object['meta'] as Node)['name'] === 'import';
}

function unwrap(node: Node): Node {
	let n = node;
	while (WRAPPERS.has(n.type)) n = n['expression'] as Node;
	return n;
}

// 글자 그대로인 첫 인자의 값. 적힌 꼴(이스케이프 포함)과 실제 값을 함께 돌려준다. 그 밖은 null.
function literalValues(node: Node, source: string): string[] | null {
	if (node.type === 'Literal' && typeof node['value'] === 'string') {
		const raw = typeof node['raw'] === 'string' ? node['raw'] : source.slice(node.start, node.end);
		return [raw.slice(1, -1), node['value']];
	}
	if (node.type === 'TemplateLiteral' && (node['expressions'] as Node[]).length === 0) {
		const value = ((node['quasis'] as Node[])[0]!['value'] as { raw: string; cooked: string | null });
		return value.cooked === null ? [value.raw] : [value.raw, value.cooked];
	}
	return null;
}

// 구문 나무의 모든 노드를 돈다. 부모·메타 정보는 따라가지 않는다.
function walk(node: unknown, visit: (n: Node) => void, seen = new Set<object>()): void {
	if (!node || typeof node !== 'object' || seen.has(node)) return;
	seen.add(node);
	if (Array.isArray(node)) {
		for (const x of node) walk(x, visit, seen);
		return;
	}
	if (typeof (node as { type?: unknown }).type === 'string') visit(node as Node);
	for (const [key, value] of Object.entries(node)) if (key !== 'parent' && key !== 'metadata') walk(value, visit, seen);
}
