/** 빌드 세대가 없는 명령과 과거 커밋에서도, 장면이 정적으로 불러 쓰는 내용 폴더를 찾는다. 코드는 실행하지 않는다. */
import { posix } from 'node:path';
import type { Node } from 'typescript';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes } from '../../platform/git.server.ts';
import type { Place } from './deck-history.server.ts';

/** 테마 판정은 빌드하지 않는다. 장면의 견본은 코드가 가져왔을 때에만 따로 견준다. */
export function pictureInput(path: string): string {
	const [root, folder, name, ...rest] = path.split('/');
	if (root === 'themes' && (name === 'theme.json' || rest.includes('theme.json'))) return '';
	if (root === 'scenes' && name === 'preview.json' && !rest.length) return path;
	return root + '/' + folder;
}

/** 문자열이나 주석에 적은 예문은 따르지 않는다. glob이나 실행할 때 정하는 대상은 여기서 확인할 수 없다. */
async function imports(path: string, text: string) {
	const refs = new Set<string>();
	// 같은 폴더의 보통 파일은 통째로 대조하므로, 다른 폴더나 견본에 닿을 수 있는 파일만 파싱한다.
	if (!/\.\.|preview|\\|\bimport\s*[.(]/.test(text)) return refs;
	let code = [text], css = '';
	if (path.endsWith('.svelte')) {
		const { parse } = await import('svelte/compiler');
		const ast = parse(text, { modern: true, filename: path });
		code = [ast.instance, ast.module].flatMap((script) => {
			if (!script) return [];
			const start = Reflect.get(script.content, 'start'), end = Reflect.get(script.content, 'end');
			if (typeof start !== 'number' || typeof end !== 'number') throw new Error('장면의 코드를 찾을 수 없습니다.');
			return [text.slice(start, end)];
		});
		css = ast.css?.content.styles ?? '';
	} else if (path.endsWith('.css')) {
		css = text;
		code = [];
	}
	if (css) {
		const { default: values } = await import('postcss-value-parser');
		let previous = '';
		values(css).walk((node) => {
			if (node.type === 'space' || node.type === 'comment') return;
			if (node.type === 'string' && (previous.endsWith('@import') || previous === 'from')) refs.add(node.value);
			if (node.type === 'function' && /^(?:url|(?:-webkit-)?image-set)$/i.test(node.value)) {
				for (const item of node.nodes) if (item.type === 'string' || item.type === 'word') refs.add(item.value);
			}
			previous = node.value.toLowerCase();
		});
	}
	if (!code.length) return refs;
	const ts = (await import('typescript')).default;
	function visit(node: Node) {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
			if (node.moduleSpecifier && !typeOnly && ts.isStringLiteral(node.moduleSpecifier)) refs.add(node.moduleSpecifier.text);
		} else if (ts.isCallExpression(node)) {
			const call = node.expression;
			if (call.kind === ts.SyntaxKind.ImportKeyword) {
				const first = node.arguments[0];
				if (!first || !ts.isStringLiteralLike(first)) throw new Error('가져올 경로가 고정되지 않았습니다.');
				refs.add(first.text);
			} else if (ts.isPropertyAccessExpression(call) && call.name.text === 'glob' && ts.isMetaProperty(call.expression)) {
				throw new Error('가져올 경로가 여러 파일에 걸칩니다.');
			}
		}
		ts.forEachChild(node, visit);
	}
	const kind = path.endsWith('.svelte') ? ts.ScriptKind.TS : undefined;
	for (const script of code) visit(ts.createSourceFile(path, script, ts.ScriptTarget.Latest, false, kind));
	return refs;
}

/** 실제 폴더나 바깥 링크를 따라가지 않는다. Git에는 장면 뿌리 바로 아래의 안전한 폴더 이름만 넘긴다. */
async function links(file: string, bytes: Uint8Array, found: Set<string>) {
	const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	for (const ref of await imports(file, text)) {
		if (!ref.startsWith('.')) continue;
		const path = posix.join(posix.dirname(file), ref.split(/[?#]/, 1)[0]);
		if (!/^scenes\/[a-zA-Z0-9_-]+\//.test(path) || path.includes('\\')) throw new Error('장면 경로를 확인할 수 없습니다.');
		found.add(path.split('/', 2).join('/'));
		if (/^scenes\/[^/]+\/preview(?:\.json)?$/.test(path)) found.add(path.endsWith('.json') ? path : path + '.json');
	}
}

/**
 * 현재의 참조만 따라가도 충분하다. 참조가 빠졌다면 가져오던 코드부터 달라진다.
 * 한 단계의 폴더를 묶어 이름과 크기를 먼저 읽고, 남은 한도에 든 코드만 읽는다. 순환은 한 번만, 긴 사슬은 미확인으로 남긴다.
 */
export async function sceneInputs({ root, head }: Place, folders: Set<string>, left: number) {
	const graph = new Map<string, Set<string> | null>();
	let next = new Set([...folders].filter((path) => path.startsWith('scenes/')));
	for (let depth = 0; next.size && depth < 8; depth++) {
		const batch = next;
		next = new Set();
		const entries = await gitBytes(root, ['ls-tree', '--full-tree', '--long', '-r', '-z', head, '--', ...batch]);
		const files: { oid: string; size: number; file: string; folder: string }[] = [];
		for (const folder of batch) graph.set(folder, new Set());
		for (const entry of new TextDecoder('utf-8', { fatal: true }).decode(entries).split('\0')) {
			if (!entry) continue;
			const tab = entry.indexOf('\t');
			const [mode, kind, oid, raw] = entry.slice(0, tab).split(/ +/);
			const file = entry.slice(tab + 1), folder = file.split('/', 2).join('/');
			if (tab < 0 || !batch.has(folder)) throw new Error('장면 파일의 목록이 올바르지 않습니다.');
			const size = Number(raw);
			if (kind !== 'blob' || !['100644', '100755'].includes(mode) || !Number.isSafeInteger(size) || size < 0) {
				graph.set(folder, null);
			} else if (/\.(?:svelte|[cm]?[jt]sx?|css)$/.test(file)) {
				if (size > left) graph.set(folder, null);
				else {
					files.push({ oid, size, file, folder });
					left -= size;
				}
			}
		}
		for await (const group of readBlobs(root, files)) {
			for (const [{ file, folder }, bytes] of group) {
				const found = graph.get(folder);
				if (found) await links(file, bytes, found).catch(() => graph.set(folder, null));
			}
		}
		for (const folder of batch) for (const path of graph.get(folder) ?? []) {
			if (!path.endsWith('/preview.json') && !graph.has(path)) next.add(path);
		}
	}
	return (paths: string[]) => {
		const used = new Set(paths);
		for (const path of used) {
			if (!path.startsWith('scenes/') || path.endsWith('/preview.json')) continue;
			const found = graph.get(path);
			if (!found) return null;
			for (const input of found) used.add(input);
		}
		return [...used];
	};
}
