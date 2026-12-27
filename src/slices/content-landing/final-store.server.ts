/**
 * 보관한 최종본을 읽는다. 커밋 하나의 목록을 고정한 뒤 이름으로 원문을 꺼내므로, 저장과 겹쳐도 한 판의 기록과 파일만 섞이지 않게 나온다.
 * Git 밖의 예제에서는 폴더의 일반 파일을 읽는다.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { withDeckId } from './deck-names.server.ts';
import { coverType, FINAL_FILES, isFinalId, readFinalRecord, type FinalRecordJson } from './final.wire.ts';
import { decode, fileTag } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

/** 경로마다 바이트 수를 안다. read는 청한 순서대로 원문을 주고, 없는 경로는 null이다. */
export type StoredFiles = {
	sizes: ReadonlyMap<string, number>;
	read(paths: readonly string[]): Promise<(Uint8Array | null)[]>;
};

/** 목록과 답에 싣는 최종본 한 줄이다. exists는 그 덱이 같은 판의 라이브에 있는지다. */
export type FinalRowJson = {
	id: string; name: string; made: string; deck: { id: string; title: string; exists: boolean };
	slides: number; stops: number; size: number; cover: boolean; etag: string;
};
export type Final = { record: FinalRecordJson; raw: object; row: FinalRowJson; cover: string | null };
type Unreadable = { id: string; message: string };

async function committed(root: string, folders: readonly string[], commit: string): Promise<StoredFiles> {
	const files = new Map<string, { oid: string; size: number }>();
	const list = await gitText(root, ['ls-tree', '-r', '-z', '--long', '--full-tree', commit, '--', ...folders]);
	for (const line of list.split('\0')) {
		const [, oid, size, path] = /^100(?:644|755) blob ([0-9a-f]{40}|[0-9a-f]{64}) +(\d+)\t(.+)$/s.exec(line) ?? [];
		if (oid && path) files.set(path, { oid, size: Number(size) });
	}
	return {
		sizes: new Map([...files].map(([path, { size }]) => [path, size])),
		async read(paths) {
			const wanted = paths.flatMap((path) => {
				const file = files.get(path);
				return file ? [{ ...file, path }] : [];
			});
			const found = new Map<string, Uint8Array>();
			for await (const batch of readBlobs(root, wanted)) for (const [{ path }, bytes] of batch) found.set(path, bytes);
			return paths.map((path) => found.get(path) ?? null);
		}
	};
}

function onDisk(root: string, folders: readonly string[]): StoredFiles {
	const sizes = new Map<string, number>();
	const walk = (path: string) => {
		const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
		if (stat?.isFile()) sizes.set(path, stat.size);
		else if (stat?.isDirectory()) for (const name of readdirSync(join(root, path))) walk(path + '/' + name);
	};
	folders.forEach(walk);
	return {
		sizes,
		read: (paths) => Promise.all(paths.map((path) => sizes.has(path) ? readFile(join(root, path)).catch(() => null) : null))
	};
}

/** 고른 폴더의 파일이다. commit을 주지 않으면 지금 HEAD를 읽는다. 쓰기 차례 밖에서도 부른다. */
export async function openStored(root: string, folders: readonly string[], commit = 'HEAD'): Promise<StoredFiles> {
	return lstatSync(join(root, '.git'), { throwIfNoEntry: false }) ? committed(root, folders, commit) : onDisk(root, folders);
}

export const finalFolder = (id: string) => 'finals/' + id;

/** 이 판의 라이브에서 본 한 줄이다. */
export function finalRow({ id, name, made, deck, slides, stops, html }: FinalRecordJson, etag: string, files: StoredFiles, cover: boolean): FinalRowJson {
	return {
		id, name, made, deck: { ...deck, exists: files.sizes.has('decks/' + deck.id + '/deck.json') }, slides, stops, size: html.size, cover, etag
	};
}

/** 기록과 구운 파일이 함께 있어야 최종본이다. 하나라도 맞지 않으면 까닭과 함께 따로 준다. 새것이 먼저다. */
export async function listFinals(files: StoredFiles): Promise<{ finals: Final[]; unreadable: Unreadable[] }> {
	const folders = new Map<string, string[]>();
	for (const path of files.sizes.keys()) {
		const [, id, file] = /^finals\/([^/]+)\/(.+)$/s.exec(path) ?? [];
		if (id && file) folders.set(id, [...folders.get(id) ?? [], file]);
	}
	const ids = [...folders.keys()];
	const records = await files.read(ids.map((id) => finalFolder(id) + '/' + FINAL_FILES.record));
	const finals: Final[] = [];
	const unreadable: Unreadable[] = [];
	ids.forEach((id, i) => {
		const bytes = records[i];
		const refuse = (message: string) => { unreadable.push({ id, message }); };
		if (!isFinalId(id)) return refuse('폴더의 이름이 최종본의 꼴이 아닙니다.');
		if (!bytes) return refuse('기록 파일이 없습니다.');
		const text = decode(bytes);
		if (text === null || !uniqueLibraryFields(text)) return refuse('기록이 JSON 이 아니거나 같은 칸이 두 번 있습니다.');
		const read = readFinalRecord(JSON.parse(text), id);
		if (!read.ok) return refuse(read.message);
		const size = files.sizes.get(finalFolder(id) + '/' + FINAL_FILES.html);
		if (size === undefined) return refuse('구운 파일이 없습니다.');
		if (size !== read.record.html.size) return refuse('구운 파일의 크기가 기록과 다릅니다.');
		const cover = folders.get(id)?.find((file) => coverType(file)) ?? null;
		finals.push({ ...read, cover, row: finalRow(read.record, fileTag(bytes), files, cover !== null) });
	});
	const at = ({ record }: Final) => Date.parse(record.made);
	finals.sort((a, b) => at(b) - at(a) || (a.record.id < b.record.id ? 1 : -1));
	return { finals, unreadable };
}

/** 이 최종본 하나다. 폴더가 없으면 null이고, 읽을 수 없으면 까닭이다. */
export async function findFinal(files: StoredFiles, id: string): Promise<Final | { message: string } | null> {
	const { finals, unreadable } = await listFinals(files);
	return finals.find(({ record }) => record.id === id) ?? unreadable.find((final) => final.id === id) ?? null;
}

/**
 * 새 덱을 만들 덱 파일의 글과 원래 덱의 id다. 최종본이 없으면 null이고, 열 수 없으면 까닭이다. 보관한 뒤에 원래 덱의 이름을 바꿨으면 덱
 * 파일의 글도 지금 이름으로 준다.
 */
export async function finalDeck(root: string, commit: string, id: string): Promise<{ source: string; text: string } | { message: string } | null> {
	const files = await openStored(root, [finalFolder(id)], commit);
	const final = await findFinal(files, id);
	if (!final || !('record' in final)) return final;
	const [bytes] = await files.read([finalFolder(id) + '/' + FINAL_FILES.deck]);
	const text = bytes && decode(bytes);
	return text && uniqueLibraryFields(text)
		? { source: final.record.deck.id, text: withDeckId(text, final.record.deck.id) } : { message: '덱 파일이 없거나 JSON 이 아닙니다.' };
}
