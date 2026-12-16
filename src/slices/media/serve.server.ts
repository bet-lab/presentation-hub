import { open, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { ByteSize, InvalidByteSize, PartialBody, UnsatisfiableRange, WholeBody } from './byte-range.values.ts';
import { readRange } from './byte-range.wire.ts';
import { InvalidMediaHash, InvalidMediaType, MediaHash, MediaType } from './media-hash.values.ts';

// 내용 뿌리의 매체를 읽는다. 바이트는 <내용 뿌리>/media/objects/<앞 두 자>/<sha256>, 형식은 media/meta/<앞 두 자>/<sha256>.json 의
// type 이다. 메타와 파일 가운데 하나라도 없거나, 링크를 풀어 내용 뿌리 밖으로 나가거나, 파일이 아니면 없는 매체다.
// 이름이 내용의 해시이므로 같은 주소는 언제나 같은 바이트다. 그래서 오래 캐시하게 한다.

const IMMUTABLE = 'public, max-age=31536000, immutable';

/** 찾은 매체. 파일은 링크를 푼 실제 경로다 */
type Found = { file: string; type: MediaType; size: ByteSize };

// 없다는 답. 파일이 없거나(ENOENT), 길의 중간이 폴더가 아닌 것(ENOTDIR)이다
const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);
const isNotFound = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' && NOT_FOUND.has(error.code);

const isInside = (dir: string, file: string): boolean => {
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** 링크를 푼 실제 경로가 root 안의 파일이면 그 경로, 없거나 밖이거나 파일이 아니면 null 이다 */
const fileInside = async (root: string, path: string): Promise<string | null> => {
	try {
		const real = await realpath(path);
		return isInside(root, real) && (await stat(real)).isFile() ? real : null;
	} catch (error) {
		if (isNotFound(error)) return null;
		throw error;
	}
};

/** 메타 파일의 type. 메타가 JSON 이 아니거나 type 이 형식 이름이 아니면 내용의 결함이라 던진다 */
const typeOf = async (metaFile: string, hash: MediaHash): Promise<MediaType> => {
	const meta: unknown = JSON.parse(await readFile(metaFile, 'utf8'));
	const raw = typeof meta === 'object' && meta !== null && 'type' in meta ? meta.type : undefined;
	const type = typeof raw === 'string' ? MediaType.parse(raw) : new InvalidMediaType();
	if (type instanceof InvalidMediaType) throw new Error(`매체 메타의 type 이 형식 이름이 아니다: ${hash.hex}`);
	return type;
};

const locate = async (contentRoot: string, sha: string): Promise<Found | null> => {
	const hash = MediaHash.parse(sha);
	if (hash instanceof InvalidMediaHash) return null;
	let root: string;
	try {
		root = await realpath(contentRoot);
	} catch (error) {
		if (isNotFound(error)) return null;
		throw error;
	}
	const metaFile = await fileInside(root, join(root, 'media', 'meta', hash.head, `${hash.hex}.json`));
	const file = await fileInside(root, join(root, 'media', 'objects', hash.head, hash.hex));
	if (metaFile === null || file === null) return null;
	const size = ByteSize.parse((await stat(file)).size);
	if (size instanceof InvalidByteSize) throw new Error(`매체 파일의 크기를 읽지 못했다: ${hash.hex}`);
	return { file, type: await typeOf(metaFile, hash), size };
};

/** 파일의 한 범위를 읽는다 */
const readPart = async (file: string, part: PartialBody): Promise<Uint8Array<ArrayBuffer>> => {
	const handle = await open(file, 'r');
	try {
		const bytes = new Uint8Array(part.length);
		let done = 0;
		while (done < part.length) {
			const { bytesRead } = await handle.read(bytes, done, part.length - done, part.start + done);
			if (bytesRead === 0) throw new Error('매체 파일이 읽는 사이에 짧아졌다');
			done += bytesRead;
		}
		return bytes;
	} finally {
		await handle.close();
	}
};

const notFound = (): Response =>
	new Response('찾을 수 없다', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** 매체의 바이트와 형식. sha 가 64자 소문자 16진수가 아니거나 매체가 없으면 null 이다 */
export async function readMedia(o: { contentRoot: string; sha: string }): Promise<{ bytes: Uint8Array; type: string } | null> {
	const found = await locate(o.contentRoot, o.sha);
	if (found === null) return null;
	const bytes = await readFile(found.file);
	return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), type: found.type.text };
}

/** GET /media/<sha256>. range 는 요청의 Range 머리다(없으면 null) */
export async function serveMedia(o: { contentRoot: string; sha: string; range: string | null }): Promise<Response> {
	const found = await locate(o.contentRoot, o.sha);
	if (found === null) return notFound();
	const headers = {
		'content-type': found.type.text,
		'cache-control': IMMUTABLE,
		'accept-ranges': 'bytes',
		'x-content-type-options': 'nosniff'
	};
	const body = readRange(o.range, found.size);
	if (body instanceof WholeBody) {
		const bytes = await readFile(found.file);
		return new Response(bytes, { status: 200, headers: { ...headers, 'content-length': String(bytes.byteLength) } });
	} else if (body instanceof PartialBody) {
		const bytes = await readPart(found.file, body);
		return new Response(bytes, {
			status: 206,
			headers: {
				...headers,
				'content-length': String(body.length),
				'content-range': `bytes ${body.start}-${body.end}/${body.size}`
			}
		});
	} else if (body instanceof UnsatisfiableRange) {
		return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${body.size}` } });
	} else {
		const unknown: never = body;
		return unknown;
	}
}
