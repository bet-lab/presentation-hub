import { createHash } from 'node:crypto';
import { ByteSize, InvalidByteSize } from './byte-range.values.ts';
import { FORMAT_HEAD_BYTES, readFormat } from './media-format.wire.ts';
import { InvalidMediaHash, MediaHash, MediaType } from './media-hash.values.ts';
export { MediaStoreUnavailable } from './store.values.ts';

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
	'application/pdf', 'application/json'
]);

/** 호출자가 전송 중 배열이나 멤버를 바꿔도 처음 확인한 값만 쓴다. */
export function storeObject({ sha256, size, type }: MediaObjectJson): MediaObjectJson {
	storeHash(sha256);
	if (ByteSize.parse(size) instanceof InvalidByteSize || !size || !formats.has(type)) {
		throw new Error(`매체 크기나 형식이 올바르지 않습니다. ${sha256}`);
	}
	return Object.freeze({ sha256, size, type });
}

/** 참고 원본은 전송용 표지만 본다. 발표에 허용하는 형식이나 참고의 본문 검사는 바꾸지 않는다. */
function matchesType(head: Uint8Array, type: string): boolean {
	if (type === 'application/pdf') return Buffer.from(head.subarray(0, 5)).equals(Buffer.from('%PDF-'));
	if (type === 'application/json') return /^\s*(?:\{|\[|"|-?\d|true|false|null)/.test(new TextDecoder().decode(head));
	const format = readFormat(head);
	return format instanceof MediaType && format.text === type;
}

/** 크기를 넘는 순간 중단한다. 파일 전체를 메모리에 올리지 않고 해시와 형식 판별용 머리만 모은다. */
export async function* checkedBytes(
	object: MediaObjectJson, bytes: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array> {
	const digest = createHash('sha256');
	const head = new Uint8Array(Math.min(object.size, FORMAT_HEAD_BYTES));
	let size = 0;
	for await (const chunk of bytes) {
		if (chunk.byteLength > object.size - size) throw new Error(`매체 크기를 초과했습니다. ${object.sha256}`);
		if (size < head.length) head.set(chunk.subarray(0, head.length - size), size);
		size += chunk.byteLength;
		digest.update(chunk);
		yield chunk;
	}
	if (size !== object.size || digest.digest('hex') !== object.sha256 || !matchesType(head, object.type)) {
		throw new Error(`매체의 크기·해시·형식이 메타와 다릅니다. ${object.sha256}`);
	}
}

/** 마지막 조각 뒤의 크기·해시 대조와 읽는 도중의 변경 검사까지 마친다. */
export async function consume(bytes: AsyncIterable<Uint8Array>): Promise<void> {
	for await (const chunk of bytes) void chunk;
}
