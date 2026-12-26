/** 저장할 판 하나에서 쓰는 곳과 지울 파일을 함께 정한다. 다른 슬라이스의 파일은 넘겨받은 판독기로만 읽는다. */
import type { LibraryItemJson } from './item.wire.ts';
import type { ReferenceFile, ReferenceResult } from './ports.ts';
import { removedItems, usedMessage, usersOf, type RemovalCatalog, type RemovalTarget } from './removal.wire.ts';

type Files = { library: readonly ReferenceFile[]; themes: readonly ReferenceFile[]; decks: readonly ReferenceFile[] };
type Row = { request: { text: string; status: string; target: unknown } | null };
type Library = Pick<RemovalCatalog, 'sets' | 'statements'> & { items: readonly LibraryItemJson[] };
type Ports = {
	library(files: readonly ReferenceFile[]): ReferenceResult<Library>;
	themes(files: readonly ReferenceFile[]): { themes: readonly { meta: RemovalCatalog['themes'][number] }[] };
	deck(text: string, options: { id: string }): { ok: true; deck: { title: string } } | { ok: false };
	hashes(files: readonly ReferenceFile[]): string[];
};

/** used는 쓰는 곳이 있어 지우지 않은 까닭이고, paths는 한 커밋에서 지울 파일이다. */
export function planRemoval(
	files: Files, path: string, rows: readonly Row[], ports: Ports
): ReferenceResult<{ paths: string[]; used: string | null }> {
	const library = ports.library(files.library);
	if (!library.ok) return library;
	const catalog: RemovalCatalog = {
		...library.value,
		themes: ports.themes([...files.library, ...files.themes]).themes.map(({ meta }) => meta),
		decks: files.decks.map((file) => {
			const id = file.path.split('/')[1];
			const read = ports.deck(new TextDecoder().decode(file.bytes), { id });
			return { title: read.ok ? read.deck.title : id, hashes: ports.hashes([file]) };
		}),
		requests: rows.flatMap(({ request }) => request && request.status !== 'done' ? [request] : [])
	};
	const [, folder, name] = path.split('/');
	const id = name.slice(0, -'.json'.length);
	const target: RemovalTarget = folder === 'sets' ? { set: id } : { item: id };
	const users = usersOf(catalog, target);
	const items = 'item' in target ? removedItems(catalog, id) : [];
	const canvases = library.value.items.flatMap((item) => items.includes(item.id) && item.kind === 'taste' && item.detail ? [item.detail.folder + '/'] : []);
	const paths = [
		...items.length ? items.map((item) => 'library/items/' + item + '.json') : [path],
		...files.library.map((file) => file.path).filter((file) => canvases.some((canvas) => file.startsWith(canvas)))
	];
	return { ok: true, value: { paths: paths.sort(), used: users && usedMessage(users) } };
}
