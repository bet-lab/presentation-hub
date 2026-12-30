/** 항목 생성은 원본 파일의 판과 새 이름의 부재를 같은 쓰기 차례에서 확인한다. 직접 올린 파일과 예제는 새 이름의 부재만 확인한다. */
import { bindCheckout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { mediaChanges } from './deck-media.server.ts';
import { createDeckUploads } from './deck-upload.server.ts';
import type { PreparedMedia } from './experiment-media.wire.ts';
import { libraryResource } from './library.wire.ts';
import type { DeckMediaPorts, LibraryFile, LibraryPorts, MediaFile } from './ports.ts';
import type { ResourceAccess } from './resource-access.server.ts';
import { conditionalJson, fileTag, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

type MediaObject = { sha256: string; size: number; type: string };
type AssetRequest = { source: string; etag: string; title: string; selection: unknown };
type UploadRequest = { title: string; source: string; rights: string };
type Prepare = (root: string, inputs: Parameters<DeckMediaPorts['prepare']>[2]) => Promise<PreparedMedia>;
type NewAsset = { id: string; name?: string; path: string };
/** files에는 원본 항목과 애셋이 함께 들고, asset은 그 가운데 애셋이다. */
type Created = { files: LibraryFile[]; asset: LibraryFile; media: PreparedMedia['files'] };
type Site = Parameters<Parameters<ResourceAccess['write']>[2]>[0];
export type AssetPorts = DeckMediaPorts & {
	parse(raw: unknown): AssetRequest | null;
	extract(root: string, input: { id: string; title: string; source: LibraryFile; selection: unknown }, media: {
		read(ref: string): Promise<{ type: string; bytes: AsyncIterable<Uint8Array> }>;
		prepare: Prepare;
	}): Promise<{ file: LibraryFile; files: PreparedMedia['files'] } | null>;
	/** 직접 올릴 때 받는 제목, 출처와 이용 조건이다. */
	parseUpload(raw: unknown): UploadRequest | null;
	/** 바이트에서 읽은 형식이다. 받지 않는 형식이면 null이다. */
	type(bytes: Uint8Array): string | null;
	/** 그림이 아니면 null이다. */
	upload(root: string, input: UploadRequest & { id: string; file: { name: string; bytes: Uint8Array } }, media: {
		type(bytes: Uint8Array): string | null;
		prepare: Prepare;
	}): Promise<Created | null>;
	/** 허브가 함께 싣는 예제 내용의 폴더다. 없거나 링크이면 null이다. */
	examples(): Promise<string | null>;
	/** 그 이름의 예제가 없으면 null이다. 같은 원본이 저장할 판에 이미 있으면 files에서 빼고, 이름만 같은 다른 원본이면 taken이다. */
	adopt(root: string, id: string, media: {
		type(bytes: Uint8Array): string | null;
		read(path: string): Promise<Uint8Array | null>;
		prepare: Prepare;
	}): Promise<Created | { taken: string } | null>;
	objects(files: readonly MediaFile[], hashes: string[]): MediaObject[];
	open(root: string, commonDir: string): Promise<{
		has(hash: string): Promise<boolean>;
		get(object: MediaObject): AsyncIterable<Uint8Array>;
		put(object: MediaObject, bytes: AsyncIterable<Uint8Array>): Promise<void>;
	}>;
	/** 덱마다 애셋이 가진 매체 가운데 그 덱이 쓰는 것이다. */
	media(items: readonly { id: string }[], decks: readonly { id: string; hashes: string[] }[]): { deck: string; hashes: string[] }[];
};

const cancelled = () => refused(409, '애셋 저장을 취소했습니다.');

async function* singleChunk(bytes: Uint8Array) {
	yield bytes;
}

export function createAssetService(access: ResourceAccess, library?: LibraryPorts, ports?: AssetPorts) {
	const uploads = createDeckUploads(access);

	/** 커밋한 새 애셋을 알리고 그 원문을 돌려준다. */
	function created(asset: LibraryFile, name?: string) {
		if (name === undefined) library?.changed();
		else library?.workspaceChanged(name);
		return new Response(Buffer.from(asset.bytes), { status: 201, headers: responseHeaders(fileTag(asset.bytes)) });
	}

	/** 새 애셋과 원본, 매체 메타를 한 커밋에 담는다. */
	async function commit(request: Request, { tx, head }: Site, { files, asset, media }: Created, message: string, name?: string) {
		if (request.signal.aborted) return cancelled();
		const changes = await mediaChanges(tx, head, media);
		if (changes instanceof Response) return changes;
		const report = await tx.save({
			expected: head, changes: [...files, ...changes], message,
			validate: async (saved) => !request.signal.aborted && await access.validate(saved) && !request.signal.aborted
		});
		if (report.problem === 'invalid' && request.signal.aborted) return cancelled();
		const response = access.complete(head, report, name);
		return response.ok ? created(asset, name) : response;
	}

	/** 예제를 내 자료로 가져온다. 열어 보기만 할 때는 부르지 않는다. */
	async function adopt(request: Request, ports: AssetPorts, { id, name, path }: NewAsset) {
		const input = await conditionalJson(request, 64 * 1024, access.localOrigin, true);
		if (input instanceof Response) return input;
		return access.write(name, ['library'], async (site) => {
			const { writer: { root, commonDir }, tx, head } = site;
			if (request.signal.aborted) return cancelled();
			const read = async (file: string) => (await tx.read(file, head)).bytes;
			if (await read(path)) return stale();
			const result = await ports.adopt(root, id, {
				type: ports.type, read, prepare: (root, inputs) => ports.prepare(root, commonDir, inputs)
			});
			if (!result) return refused(404, '예제를 찾지 못했습니다.');
			if ('taken' in result) return refused(409, '같은 이름(' + result.taken + ')을 쓰는 다른 참고가 내 자료에 있어 가져오지 않았습니다.');
			return commit(request, site, result, '예제 애셋 ' + id + ' 가져오기', name);
		});
	}

	/** 다 받은 파일과 출처를 한 커밋으로 저장한다. 원본 항목을 함께 만들어 출처와 이용 조건이 참고에도 남는다. */
	async function upload(request: Request, ports: AssetPorts, { id, name, path }: NewAsset, key: string, input: { text: string; tag: string }) {
		const data = uniqueLibraryFields(input.text) && ports.parseUpload(JSON.parse(input.text));
		if (!data || !/^[a-f0-9]{32}$/.test(key)) return refused(400, '제목, 출처와 이용 조건을 확인해 주세요.');
		return access.write(name, ['library'], async (site) => {
			const { writer: { root, commonDir }, tx, head } = site;
			if (request.signal.aborted) return cancelled();
			if ((await tx.read(path, head)).bytes) return stale();
			const files = uploads.take(key, path, name, input.tag);
			if (files instanceof Response) return files;
			const [file] = files;
			if (!file || files.length > 1) return refused(400, '한 번에 파일 하나만 올릴 수 있습니다.');
			const result = await ports.upload(root, { ...data, id, file: { name: file.name, bytes: file.bytes } }, {
				type: ports.type, prepare: (root, inputs) => ports.prepare(root, commonDir, inputs)
			}).catch(() => null);
			if (!result || result.asset.path !== path) return refused(422, '그림이나 SVG 파일만 올릴 수 있습니다. 파일의 형식과 내용을 확인해 주세요.');
			return commit(request, site, result, '애셋 ' + id + ' 올리기\n\n' + file.name, name);
		});
	}

	return async (request: Request, { id, name, media, example }: { id: string; name?: string; media?: true; example?: true }) => {
		const target = libraryResource({ name, collection: 'items', id });
		if (!ports || !library || !target?.path || !id.startsWith('asset-') || id.length > 250) {
			return refused(404, '애셋 이름을 확인해 주세요.');
		}
		if (media) return uploads.receive(request, target.path, name, 'create');
		if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
		if (example) return adopt(request, ports, { id, name, path: target.path });
		const input = await conditionalJson(request, 64 * 1024, access.localOrigin, true);
		if (input instanceof Response) return input;
		const key = request.headers.get('x-deck-media');
		if (key !== null) return upload(request, ports, { id, name, path: target.path }, key, input);
		const data = uniqueLibraryFields(input.text) && ports.parse(JSON.parse(input.text));
		if (!data) return refused(400, '애셋을 뽑을 원본과 요청 형식을 확인해 주세요.');
		const path = libraryResource({ collection: 'items', id: data.source })?.path;
		if (!path) return refused(400, '원래 항목을 확인해 주세요.');

		return access.write(name, ['library'], async ({ writer, tx, head }) => {
			if (request.signal.aborted) return cancelled();
			const files = await readTransferFiles(await bindCheckout(writer), head, 'library');
			const source = files.library.find((file) => file.path === path);
			if (!source || fileTag(source.bytes) !== data.etag || files.library.some((file) => file.path === target.path)) return stale();
			const { root, commonDir } = writer;
			const result = await ports.extract(root, { id, title: data.title, source, selection: data.selection }, {
				read: async (ref) => {
					const hash = ref.slice('media:'.length);
					const object = ports.objects(files.media, [hash]).find((entry) => entry.sha256 === hash);
					if (!object) throw new Error('원본 파일이 없습니다.');
					const store = await ports.open(root, commonDir);
					// 공개 예제의 원본은 Git이 보관한다. 작업 트리에서 다시 읽지 않고 같은 판의 blob만 검증해 놓는다.
					if (!await store.has(hash)) {
						const tracked = await tx.read(`media/objects/${hash.slice(0, 2)}/${hash}`, head);
						if (!tracked.bytes || tracked.mode !== '100644') throw new Error('보관한 원본 파일이 없습니다.');
						await store.put(object, singleChunk(tracked.bytes));
					}
					return { type: object.type, bytes: store.get(object) };
				},
				prepare: (root, inputs) => ports.prepare(root, commonDir, inputs)
			}).catch(() => null);
			if (!result || result.file.path !== target.path) return refused(422, '원본 파일과 선택한 범위를 확인해 주세요.');
			if (request.signal.aborted) return cancelled();
			const changes = await mediaChanges(tx, head, result.files);
			if (changes instanceof Response) return changes;
			const report = await tx.save({
				expected: head, changes: [result.file, ...changes], message: '애셋 ' + id + ' 추출 (' + data.source + ')',
				validate: async (commit) => !request.signal.aborted && await access.validate(commit) && !request.signal.aborted
			});
			if (report.problem === 'invalid' && request.signal.aborted) return cancelled();
			const response = access.complete(head, report, name);
			return response.ok ? created(result.file, name) : response;
		});
	};
}
