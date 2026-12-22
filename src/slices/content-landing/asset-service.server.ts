/** 항목 생성은 원본 파일의 판과 새 이름의 부재를 같은 쓰기 차례에서 확인한다. */
import { bindCheckout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { mediaChanges } from './deck-media.server.ts';
import type { PreparedMedia } from './experiment-media.wire.ts';
import { libraryResource } from './library.wire.ts';
import type { LibraryFile, LibraryPorts, MediaFile } from './ports.ts';
import type { ResourceAccess } from './resource-access.server.ts';
import { conditionalJson, fileTag, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

type MediaObject = { sha256: string; size: number; type: string };
type Prepare = (root: string, inputs: readonly { name: string; bytes: Uint8Array }[]) => Promise<PreparedMedia>;
type AssetRequest = { source: string; etag: string; title: string; selection: unknown };
export type AssetPorts = {
	parse(raw: unknown): AssetRequest | null;
	extract(root: string, input: { id: string; title: string; source: LibraryFile; selection: unknown }, media: {
		read(ref: string): Promise<{ type: string; bytes: AsyncIterable<Uint8Array> }>;
		prepare: Prepare;
	}): Promise<{ file: LibraryFile; files: PreparedMedia['files'] } | null>;
	objects(files: readonly MediaFile[], hashes: string[]): MediaObject[];
	open(root: string, commonDir: string): Promise<{
		has(hash: string): Promise<boolean>;
		get(object: MediaObject): AsyncIterable<Uint8Array>;
		put(object: MediaObject, bytes: AsyncIterable<Uint8Array>): Promise<void>;
	}>;
	prepare(root: string, commonDir: string, inputs: Parameters<Prepare>[1]): Promise<PreparedMedia>;
	hashes(files: readonly LibraryFile[]): string[];
	usage(items: readonly { id: string }[], decks: readonly { id: string; hashes: string[] }[]): { item: string; decks: string[] }[];
};

const cancelled = () => refused(409, '애셋 저장을 취소했습니다.');

async function* singleChunk(bytes: Uint8Array) {
	yield bytes;
}

export function createAssetService(access: ResourceAccess, library?: LibraryPorts, ports?: AssetPorts) {
	return async (request: Request, { id, name }: { id: string; name?: string }) => {
		const target = libraryResource({ name, collection: 'items', id });
		if (!ports || !library || !target?.path || !id.startsWith('asset-') || id.length > 250) {
			return refused(404, '애셋 이름을 확인해 주세요.');
		}
		if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
		const input = await conditionalJson(request, 64 * 1024, access.localOrigin, true);
		if (input instanceof Response) return input;
		const data = uniqueLibraryFields(input.text) && ports.parse(JSON.parse(input.text));
		if (!data) return refused(400, '애셋을 뽑을 원본과 요청 형식을 확인해 주세요.');
		const path = libraryResource({ collection: 'items', id: data.source })?.path;
		if (!path) return refused(400, '원래 항목을 확인해 주세요.');

		return access.write(name, async ({ writer, tx, head }) => {
			if (request.signal.aborted) return cancelled();
			const files = await readTransferFiles(await bindCheckout(writer), head, 'library');
			const source = files.library.find((file) => file.path === path);
			if (!source || fileTag(source.bytes) !== data.etag || files.library.some((file) => file.path === target.path)) return stale();
			const { root, commonDir } = writer;
			const result = await ports.extract(root, { id, title: data.title, source, selection: data.selection }, {
				read: async (ref) => {
					const hash = ref.slice('media:'.length);
					const object = ports.objects(files.media, [hash]).find((entry) => entry.sha256 === hash);
					if (!object) throw new Error('원본 매체가 없습니다.');
					const store = await ports.open(root, commonDir);
					// 공개 예제의 원본은 Git이 보관한다. 작업 트리에서 다시 읽지 않고 같은 판의 blob만 검증해 놓는다.
					if (!await store.has(hash)) {
						const tracked = await tx.read(`media/objects/${hash.slice(0, 2)}/${hash}`, head);
						if (!tracked.bytes || tracked.mode !== '100644') throw new Error('보관한 원본 매체가 없습니다.');
						await store.put(object, singleChunk(tracked.bytes));
					}
					return { type: object.type, bytes: store.get(object) };
				},
				prepare: (root, inputs) => ports.prepare(root, commonDir, inputs)
			}).catch(() => null);
			if (!result || result.file.path !== target.path) return refused(422, '원본 매체와 선택한 범위를 확인해 주세요.');
			if (request.signal.aborted) return cancelled();
			const changes = await mediaChanges(tx, head, result.files);
			if (changes instanceof Response) return changes;
			const report = await tx.save({
				expected: head, changes: [result.file, ...changes], message: '애셋 ' + id + ' 추출 (' + data.source + ')',
				validate: async (commit) => !request.signal.aborted && await access.validate(commit) && !request.signal.aborted
			});
			if (report.problem === 'invalid' && request.signal.aborted) return cancelled();
			const response = access.complete(head, report, name);
			if (!response.ok) return response;
			if (name === undefined) library.changed();
			else library.workspaceChanged(name);
			return new Response(Buffer.from(result.file.bytes), { status: 201, headers: responseHeaders(fileTag(result.file.bytes)) });
		});
	};
}
