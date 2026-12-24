/**
 * 그림을 정하는 코드의 서명. 묶은 파일이 아니라 묶기 전의 모듈로 만든다. 묶음은 여러 장면이 함께 쓰는 청크를 나누어 담으므로,
 * 장면 하나가 런타임의 함수를 하나 더 쓰기만 해도 공용 청크가 달라져 고치지 않은 장면의 파일까지 바뀐다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { Rolldown } from 'vite';
import { styleText } from './drawing-style.server.ts';

const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** 빌드마다 자리가 다른 폴더를 글에서 뺀다. 한 폴더가 다른 폴더 안에 있을 수 있어 긴 것부터 뺀다. */
export const withoutFolders = (text: string, folders: readonly string[]): string =>
	folders.toSorted((a, b) => b.length - a.length).reduce((rest, folder) => rest.replaceAll(folder, ''), text);

/**
 * 모듈의 폴더부터 위로 있는 package.json의 서명. 모듈의 형식, 이름이 가리키는 파일, 부작용만 쓰는 import를 남길지를 정하는데 그 답은
 * 모듈의 코드에 나타나지 않는다. 어느 칸이 묶음에 닿는지 가리지 않고 모두 본다. 설치한 패키지는 그 패키지의 것까지만 본다.
 */
function declarations() {
	const known = new Map<string, string>();
	const above = (dir: string): string => {
		if (basename(dir) === 'node_modules') return '';
		const found = known.get(dir);
		if (found !== undefined) return found;
		let own = '';
		try {
			own = readFileSync(join(dir, 'package.json'), 'utf8');
		} catch { /* 없거나 읽지 못하는 것은 묶는 쪽도 읽지 못한다 */ }
		const signature = digest(JSON.stringify([own, dirname(dir) === dir ? '' : above(dirname(dir))]));
		known.set(dir, signature);
		return signature;
	};
	return (id: string) => isAbsolute(id) ? above(dirname(id)) : '';
}

/**
 * 진입점마다의 서명을 만드는 함수. 진입 모듈이 닿는 모듈마다 코드와 불러오는 차례, 위에 있는 package.json을 보고, 그 진입점이 쓰는 CSS와
 * 자산의 내용을 본다. css는 붙는 차례대로의 파일 이름, folders는 빌드마다 자리가 다른 폴더다. 코드를 읽지 못한 모듈이 있으면 앞 판과
 * 같다고 할 수 없어 null이다.
 */
export function drawingCodes(
	graph: Pick<Rolldown.PluginContext, 'getModuleInfo'>, bundle: Rolldown.OutputBundle, folders: readonly string[]
): (entry: Rolldown.OutputChunk, css: readonly string[]) => string | null {
	const declared = declarations();
	const bare = (text: string) => withoutFolders(text, folders);
	const bytes = (name: string) => {
		const file = bundle[name];
		return file?.type === 'asset' ? Buffer.from(file.source) : Buffer.from(name);
	};
	return (entry, css) => {
		const modules = new Set(entry.facadeModuleId === null ? [] : [entry.facadeModuleId]);
		const code: unknown[] = [];
		for (const id of modules) {
			const info = graph.getModuleInfo(id);
			if (typeof info?.code !== 'string') return null;
			const { importedIds, dynamicallyImportedIds } = info;
			for (const next of [...importedIds, ...dynamicallyImportedIds]) modules.add(next);
			code.push([bare(id), digest(bare(info.code)), importedIds.map(bare), dynamicallyImportedIds.map(bare), declared(id)]);
		}
		const chunks = new Set([entry.fileName]);
		const files = new Set<string>();
		for (const name of chunks) {
			const chunk = bundle[name];
			if (chunk?.type !== 'chunk') continue;
			for (const next of [...chunk.imports, ...chunk.dynamicImports]) chunks.add(next);
			for (const file of [...(chunk.viteMetadata?.importedCss ?? []), ...(chunk.viteMetadata?.importedAssets ?? [])]) files.add(file);
		}
		const style = styleText(css.map((name) => bytes(name).toString()));
		const assets = [...files].filter((name) => !css.includes(name)).map((name) => digest(bytes(name))).sort();
		return digest(JSON.stringify([code, style, assets]));
	};
}
