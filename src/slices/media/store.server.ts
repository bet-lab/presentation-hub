import { createHash } from 'node:crypto';
import { ByteSize, InvalidByteSize } from './byte-range.values.ts';
import { hashedFormat, isDocument, MAX_DOCUMENT_BYTES } from './document.server.ts';
import { FORMAT_HEAD_BYTES, readFormat } from './media-format.wire.ts';
import { InvalidMediaHash, MediaHash, MediaType } from './media-hash.values.ts';
import { InvalidMediaBytes } from './store.values.ts';
export { InvalidMediaBytes, MEDIA_FILE_LIMIT, MediaNotUploaded, MediaStoreUnavailable, MediaTooLarge } from './store.values.ts';

/** 한 커밋의 메타 파일에서 읽은, 전송 전후에 대조할 값. */
export type MediaObjectJson = { sha256: string; size: number; type: string };

/**
 * 슬라이스 안에서 배선이 주입하는 저장소. 목록과 존재 조회는 이름만 확인한다.
 * get은 끝까지 읽어야 검증이 끝난다. put은 끝까지 받은 검증된 파일만 한 번에 공개한다.
 */
export type MediaStore = {
	has(sha256: string): Promise<boolean>;
	put(object: MediaObjectJson, bytes: AsyncIterable<Uint8Array>): Promise<void>;
	get(object: MediaObjectJson): AsyncIterable<Uint8Array>;
	list(): Promise<string[]>;
};

/** 경로를 조립하기 전에 반드시 확인한다. */
export function storeHash(raw: string): MediaHash {
	const hash = MediaHash.parse(raw);
	if (typeof raw !== 'string' || hash instanceof InvalidMediaHash) throw new Error('매체 해시가 올바르지 않습니다.');
	return hash;
}

const formats = new Set([
	MediaType.PNG.text, MediaType.JPEG.text, MediaType.WEBP.text, MediaType.AVIF.text,
	MediaType.GIF.text, MediaType.SVG.text, MediaType.MP4.text, MediaType.WEBM.text, MediaType.MOV.text,
	MediaType.PDF.text, MediaType.EXTRACTION.text
]);

/** 호출자가 전송 중 배열이나 멤버를 바꿔도 처음 확인한 값만 쓴다. */
export function storeObject({ sha256, size, type }: MediaObjectJson): MediaObjectJson {
	storeHash(sha256);
	if (ByteSize.parse(size) instanceof InvalidByteSize || !size || !formats.has(type) ||
		(isDocument(type) && size > MAX_DOCUMENT_BYTES)) {
		throw new Error(`매체 크기나 형식이 올바르지 않습니다. ${sha256}`);
	}
	return Object.freeze({ sha256, size, type });
}

/**
 * 크기를 넘는 순간 중단한다. 그림과 영상은 머리만 모은다. 문서는 상한 안에서 전체를
 * 모아 검증을 마쳐야 내주므로, 손상된 원문은 첫 조각도 밖으로 나가지 않는다.
 */
export async function* checkedBytes(
	object: MediaObjectJson, bytes: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array> {
	const digest = createHash('sha256');
	const document = isDocument(object.type);
	const sample = new Uint8Array(document ? object.size : Math.min(object.size, FORMAT_HEAD_BYTES));
	let size = 0;
	for await (const chunk of bytes) {
		if (chunk.byteLength > object.size - size) throw InvalidMediaBytes.of(object.sha256, '매체 크기를 초과했습니다.');
		if (size < sample.length) sample.set(chunk.subarray(0, sample.length - size), size);
		size += chunk.byteLength;
		digest.update(chunk);
		if (!document) yield chunk;
	}
	const matches = size === object.size && digest.digest('hex') === object.sha256;
	const format = matches && (document ? await hashedFormat(object.sha256, sample) : readFormat(sample));
	if (!(format instanceof MediaType) || format.text !== object.type) {
		throw InvalidMediaBytes.of(object.sha256, '매체의 크기·해시·형식이 메타와 다릅니다.');
	}
	if (document) yield sample;
}

/** 마지막 조각 뒤의 크기·해시 대조와 읽는 도중의 변경 검사까지 마친다. */
export async function consume(bytes: AsyncIterable<Uint8Array>): Promise<void> {
	for await (const chunk of bytes) void chunk;
}
