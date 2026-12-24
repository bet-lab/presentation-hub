/**
 * 그림을 정하는 코드의 서명. 묶은 파일이 아니라 묶기 전의 모듈로 만든다. 묶음은 여러 장면이 함께 쓰는 청크를 나누어 담으므로,
 * 장면 하나가 런타임의 함수를 하나 더 쓰기만 해도 공용 청크가 달라져 고치지 않은 장면의 파일까지 바뀐다.
 */
import { createHash } from 'node:crypto';
import type { Rolldown } from 'vite';

const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** 빌드마다 자리가 다른 폴더를 글에서 뺀다. 한 폴더가 다른 폴더 안에 있을 수 있어 긴 것부터 뺀다. */
export const withoutFolders = (text: string, folders: readonly string[]): string =>
	folders.toSorted((a, b) => b.length - a.length).reduce((rest, folder) => rest.replaceAll(folder, ''), text);

/**
 * 진입 모듈이 닿는 모듈마다의 코드와, 그 진입점이 쓰는 CSS·자산의 바이트. folders 는 빌드마다 자리가 다른 폴더다.
 * 코드를 읽지 못한 모듈이 있으면 앞 판과 같다고 할 수 없어 null이다.
 */
export function drawingCode(
	graph: Pick<Rolldown.PluginContext, 'getModuleInfo'>, bundle: Rolldown.OutputBundle,
	entry: Rolldown.OutputChunk, folders: readonly string[]
): string | null {
	const modules = new Set(entry.facadeModuleId === null ? [] : [entry.facadeModuleId]);
	const code: [string, string][] = [];
	for (const id of modules) {
		const info = graph.getModuleInfo(id);
		if (typeof info?.code !== 'string') return null;
		code.push([withoutFolders(id, folders), digest(withoutFolders(info.code, folders))]);
		for (const next of [...info.importedIds, ...info.dynamicallyImportedIds]) modules.add(next);
	}
	const chunks = new Set([entry.fileName]);
	const files = new Set<string>();
	for (const name of chunks) {
		const chunk = bundle[name];
		if (chunk?.type !== 'chunk') continue;
		for (const next of [...chunk.imports, ...chunk.dynamicImports]) chunks.add(next);
		for (const file of [...(chunk.viteMetadata?.importedCss ?? []), ...(chunk.viteMetadata?.importedAssets ?? [])]) files.add(file);
	}
	const assets = [...files].map((name) => {
		const file = bundle[name];
		return file?.type === 'asset' ? digest(file.source) : name;
	});
	return digest(JSON.stringify([code.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), assets.sort()]));
}
