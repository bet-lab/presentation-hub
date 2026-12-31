import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { isDescendant } from '../../platform/real-path.server.ts';
import { ByteSize, InvalidByteSize, PartialBody, UnsatisfiableRange, WholeBody } from './byte-range.values.ts';
import { readRange } from './byte-range.wire.ts';
import { derivedMedia, selectForBake } from './derived.server.ts';
import type { BakeSelectionJson, DerivedMediaJson, MediaUseJson } from './derived.wire.ts';
import { isDocument, readDocumentFile } from './document.server.ts';
import { deviceMediaDir, objectFile, shelfHomes } from './homes.server.ts';
import { createHashReader, createPixelReader } from './image-cache.server.ts';
import { FORMAT_HEAD_BYTES, readFormat } from './media-format.wire.ts';
import { InvalidMediaHash, MediaHash, MediaType, UnsupportedFormat } from './media-hash.values.ts';
import { holdMedia } from './open-media.server.ts';
import type { ReadCheckout } from './ports.ts';
import { verifiedType } from './verified-files.server.ts';

// 그림·영상은 찾는 폴더들(homes.server.ts 의 objectHomes)에서 차례로 찾고, 형식은 바이트의 머리에서 읽는다
// (media-format.wire.ts). 메타 파일은 보지 않는다: 메타 파일은 넣은 브랜치에만 있고, 형식은 바이트로 정해지는 값이다.
// 파일이 없거나, 링크를 풀어 찾는 폴더 밖으로 나가거나, 파일이 아니거나, 받지 않는 형식이면 그 폴더에는 없는 매체다.
// 참고 문서는 기기에서만 찾고, 본문과 해시를 검증한 뒤 내려받기로 내준다. 장면이나 굽기에는 쓰지 않는다.

const IMMUTABLE = 'public, max-age=31536000, immutable';

// 매체 주소를 문서로 바로 열어도(SVG) 스크립트가 돌지 않고 다른 자원을 받지 않는다. SVG 안의 스타일은 그대로 걸린다
const NO_SCRIPT = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

// 흐름으로 내줄 때 한 번에 읽는 크기
const CHUNK_BYTES = 64 * 1024;

/** 찾은 매체. file 은 링크를 푼 실제 경로다 */
type Found = { file: string; type: MediaType; size: ByteSize };

// 없다는 답. 파일이 없거나(ENOENT), 길의 중간이 폴더가 아닌 것(ENOTDIR)이다
const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);
const isNotFound = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' && NOT_FOUND.has(error.code);

/** 없으면 null 로 바꾼다. 읽지 못한 다른 까닭(권한 등)은 그대로 던진다 */
const orNull = async <T>(found: Promise<T>): Promise<T | null> => {
	try {
		return await found;
	} catch (error) {
		if (isNotFound(error)) return null;
		throw error;
	}
};

/** buffer 를 파일의 처음부터 채운다. 파일이 그보다 짧으면 읽은 만큼만 든 조각을 준다 */
const readHead = async (handle: FileHandle, buffer: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> => {
	let done = 0;
	while (done < buffer.length) {
		const { bytesRead } = await handle.read(buffer, done, buffer.length - done, done);
		if (bytesRead === 0) break;
		done += bytesRead;
	}
	return buffer.subarray(0, done);
};

/** 열어 둔 파일의 크기와 형식. 파일이 아니거나 받지 않는 형식이면 null 이다 */
const describe = async (handle: FileHandle, hash: MediaHash): Promise<{ type: MediaType; size: ByteSize } | null> => {
	const stats = await handle.stat();
	if (!stats.isFile()) return null;
	const size = ByteSize.parse(stats.size);
	if (size instanceof InvalidByteSize) throw new Error(`매체 파일의 크기를 읽지 못했다: ${hash.hex}`);
	const type = readFormat(await readHead(handle, new Uint8Array(Math.min(FORMAT_HEAD_BYTES, size.bytes))));
	return type instanceof UnsupportedFormat ? null : { type, size };
};

/** 찾는 폴더 하나(objects)에서 그 해시의 매체를 찾는다 */
const findIn = async (objects: string, hash: MediaHash): Promise<Found | null> => {
	const root = await orNull(realpath(objects));
	if (root === null) return null;
	const file = await orNull(realpath(objectFile(root, hash)));
	if (file === null || !isDescendant(root, file)) return null;
	const handle = await orNull(open(file, 'r'));
	if (handle === null) return null;
	try {
		const described = await describe(handle, hash);
		return described === null ? null : { file, ...described };
	} finally {
		await handle.close();
	}
};

const locate = async (homes: readonly string[], sha: string): Promise<Found | null> => {
	const hash = MediaHash.parse(sha);
	if (hash instanceof InvalidMediaHash) return null;
	for (const objects of homes) {
		const found = await findIn(objects, hash);
		if (found !== null) return found;
	}
	return null;
};

/**
 * 파일의 한 범위를 흐름으로 낸다. 읽는 쪽이 달라는 만큼만 읽고(받는 쪽이 느리면 기다린다), 파일은 처음 읽을 때 연다.
 * 다 냈거나, 읽다 실패했거나, 읽는 쪽이 그만두면 파일을 닫는다
 */
const streamOf = (file: string, start: number, length: number): ReadableStream<Uint8Array> => {
	let handle: FileHandle | null = null;
	let ended = false;
	let at = start;
	let left = length;
	const end = async (): Promise<void> => {
		ended = true;
		const opened = handle;
		handle = null;
		await opened?.close();
	};
	/** 다음 조각. 읽는 쪽이 그만둔 뒤면 null 이다 */
	const next = async (): Promise<Uint8Array | null> => {
		if (handle === null) {
			const opened = await open(file, 'r');
			// 여는 사이에 읽는 쪽이 그만두었으면 연 것을 닫고 끝낸다
			if (ended) {
				await opened.close();
				return null;
			}
			handle = opened;
		}
		const chunk = new Uint8Array(Math.min(CHUNK_BYTES, left));
		const { bytesRead } = await handle.read(chunk, 0, chunk.length, at);
		if (bytesRead === 0) throw new Error('매체 파일이 읽는 사이에 짧아졌다');
		at += bytesRead;
		left -= bytesRead;
		return chunk.subarray(0, bytesRead);
	};
	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				try {
					const chunk = left > 0 ? await next() : null;
					if (ended) return;
					if (chunk !== null) controller.enqueue(chunk);
					if (left === 0) {
						await end();
						controller.close();
					}
				} catch (error) {
					await end().catch(() => undefined);
					controller.error(error);
				}
			},
			cancel: end
		},
		// 읽는 쪽이 달라기 전에는 읽지 않는다. 본문을 읽지 않고 버린 응답은 파일을 열지 않는다
		{ highWaterMark: 0 }
	);
};

const notFound = (): Response =>
	new Response('찾을 수 없다', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** 매체의 바이트와 형식. sha 가 64자 소문자 16진수가 아니거나 매체가 없으면 null 이다 */
const readMedia = async (homes: readonly string[], sha: string): Promise<{ bytes: Uint8Array; type: string } | null> => {
	const found = await locate(homes, sha);
	if (found === null) return null;
	const handle = await open(found.file, 'r');
	try {
		const bytes = await handle.readFile();
		return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), type: found.type.text };
	} finally {
		await handle.close();
	}
};

/** 해시가 가리키는 기기 파일만 고른다. 내용 폴더와 예제의 일반 파일은 문서로 내주지 않는다. */
async function documentFile(device: string | null, sha: string) {
	const hash = MediaHash.parse(sha);
	if (!device || hash instanceof InvalidMediaHash) return null;
	const file = objectFile(device, hash);
	return await orNull(realpath(file)) === file ? { file, hash } : null;
}

async function locateDocument(device: string | null, sha: string) {
	const found = await documentFile(device, sha);
	if (!found) return null;
	const { file, hash } = found;
	const handle = await orNull(open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK));
	if (!handle) return null;
	try {
		const document = await readDocumentFile(handle, hash);
		if (!document) return null;
		const size = ByteSize.parse(document.bytes.length);
		return size instanceof InvalidByteSize ? null : { ...document, size };
	} finally {
		await handle.close();
	}
}

/** GET /media/<sha256>. 그림·영상은 요청 범위만 읽고 문서는 검증한 사본에서 그 범위를 보낸다. */
const serveMedia = async (homes: Awaited<ReturnType<typeof shelfHomes>>, sha: string, range: string | null): Promise<Response> => {
	const found = await locate(homes.visual, sha) ?? await locateDocument(homes.device, sha);
	if (found === null) return notFound();
	const bytes = (start: number, length: number) => 'bytes' in found
		? found.bytes.subarray(start, start + length)
		: streamOf(found.file, start, length);
	return mediaResponse(found, range, bytes, 'bytes' in found);
};

/** 내장 그림도 파일과 같은 해시 주소, 범위 요청과 응답 머리를 쓴다. 내용의 매체 저장소와 파생본 표는 건드리지 않는다. */
export function withBuiltinSvg<Name extends string>(shelf: Pick<MediaShelf, 'serve' | 'verified'>, pictures: Readonly<Record<Name, string>>) {
	const images = new Map<string, { data: Uint8Array<ArrayBuffer>; size: ByteSize }>();
	const add = (svg: string): string => {
		const data = new TextEncoder().encode(svg);
		const hash = createHash('sha256').update(data).digest('hex');
		const size = ByteSize.parse(data.byteLength);
		if (size instanceof InvalidByteSize) throw new Error('내장 그림의 크기를 읽지 못했다');
		images.set(hash, { data, size });
		return 'media:' + hash;
	};
	const refs: Record<Name, string> = { ...pictures };
	for (const name in pictures) refs[name] = add(pictures[name]);
	return {
		refs,
		serve: async (sha: string, range: string | null) => {
			const image = images.get(sha);
			return image
				? mediaResponse({ type: MediaType.SVG, size: image.size }, range, (start, length) => image.data.subarray(start, start + length), false)
				: shelf.serve(sha, range);
		},
		verified: async (sha: string) => images.has(sha) || shelf.verified(sha)
	};
}

function mediaResponse(
	found: { type: MediaType; size: ByteSize }, range: string | null,
	bytes: (start: number, length: number) => BodyInit, attachment: boolean
) {
	const headers = {
		'content-type': found.type.text,
		...(attachment ? { 'cache-control': 'private, no-store', 'content-disposition': 'attachment' } : { 'cache-control': IMMUTABLE }),
		'accept-ranges': 'bytes',
		'x-content-type-options': 'nosniff',
		'content-security-policy': NO_SCRIPT
	};
	const body = readRange(range, found.size);
	if (body instanceof WholeBody) {
		return new Response(bytes(0, found.size.bytes), {
			status: 200,
			headers: { ...headers, 'content-length': String(found.size.bytes) }
		});
	} else if (body instanceof PartialBody) {
		return new Response(bytes(body.start, body.length), {
			status: 206,
			headers: {
				...headers,
				'content-length': String(body.length),
				'content-range': `bytes ${body.start}-${body.end}/${body.size}`
			}
		});
	} else if (body instanceof UnsatisfiableRange) {
		// 보낼 바이트가 없다. 크기만 알린다
		return new Response(null, { status: 416, headers: { 'content-range': `bytes */${body.size}` } });
	} else {
		const unknown: never = body;
		return unknown;
	}
}

/** 한 내용 폴더의 매체를 읽는 창구 */
export type MediaShelf = {
	/** GET /media/<sha256> 의 응답. range 는 요청의 Range 머리다(없으면 null) */
	serve(sha: string, range: string | null): Promise<Response>;
	/** 매체의 바이트와 형식. 없으면 null 이다 */
	read(sha: string): Promise<{ bytes: Uint8Array; type: string } | null>;
	/** 그 매체의 바이트가 이 기기에 있는가 */
	has(sha: string): Promise<boolean>;
	/** 실제 바이트의 해시를 확인한다. 고정한 메타가 있으면 크기와 형식도 대조한다. */
	verified(sha: string, meta?: { size: number; type: string }): Promise<boolean>;
	/**
	 * 덱이 가리키는 원본(uses 는 픽셀 읽기 포함, originals 는 해시만)마다 고른 파생본의 표. 관계 파일은 그 덱이 든 내용 폴더(contentRoot. 작업 공간이면 그
	 * 워크트리)에서 읽고, 한 역할에 여럿이면 정책의 판이 가장 큰 것, 판이 같으면 해시가 가장 작은 것 가운데 이 창구가 바이트를
	 * 내줄 수 있는 첫 것을 고른다. 발표 화면과 PDF 가 이 함수 하나로 같은 파생본을 쓴다
	 */
	derived(o: { contentRoot: string } & ({ originals: readonly string[] } | { uses: readonly MediaUseJson[] })): Promise<DerivedMediaJson>;
	/**
	 * 문서가 늦게 읽을 원본과 파생본을 자동 정리에서 지킨다. 지킨 뒤에 모두 있으면 true 다. 표시하지 못해도 던지지 않는다. 정리보다
	 * 발표를 여는 일이 먼저다
	 */
	hold(uses: readonly MediaUseJson[], derived?: DerivedMediaJson): Promise<boolean>;
	/**
	 * 덱을 열고 그 매체를 지킨다. 덱을 읽고 표시하기까지 다른 허브가 그 매체를 지웠으면 덱이 먼저 바뀐 것이므로 한 번 더 연다. 원래 없던
	 * 매체도 구분하지 못해 한 번 더 열지만, 그대로 돌려준다
	 */
	openHeld<T extends { uses: readonly MediaUseJson[]; derived?: DerivedMediaJson }>(open: () => Promise<T>): Promise<T>;
	/** 구운 HTML 에 실을 원본별 해시 표와 중복을 뺀 매체 목록을 낸다 */
	selectForBake(o: { contentRoot: string; uses: readonly MediaUseJson[] }): Promise<BakeSelectionJson>;
};

/**
 * 내용 폴더의 매체를 읽는 창구를 연다. 찾는 폴더들은 처음 읽을 때 한 번 정해 그 뒤로 그대로 쓴다(내용 폴더가 git 워크트리인지는
 * 도는 동안 바뀌지 않는다고 본다). 정하다 실패하면(git 을 띄우지 못했다 등) 그 읽기는 던지고, 다음 읽기가 다시 정한다
 */
export function openMediaShelf(o: { contentRoot: string; hubRoot: string }, ports: { readCheckout: ReadCheckout }): MediaShelf {
	/** 한 번 정한 값을 그대로 쓴다. 정하다 실패하면 다음에 다시 정한다 */
	const once = <T>(find: () => Promise<T>): (() => Promise<T>) => {
		let settled: Promise<T> | null = null;
		return () => {
			settled ??= find().catch((error: unknown) => {
				settled = null;
				throw error;
			});
			return settled;
		};
	};
	const homes = once(() => shelfHomes(o, ports.readCheckout));
	const device = once(async () => {
		const checkout = await ports.readCheckout(o.contentRoot);
		return checkout && deviceMediaDir(checkout.commonDir);
	});
	const pixels = createPixelReader();
	const verify = createHashReader();
	/** 후보 파일은 매번 다시 찾고, 크기를 견준 뒤 필요할 때만 해독한다 */
	const candidate = async (sha: string) => {
		const found = await locate((await homes()).visual, sha);
		return found === null ? null : { ...found, pixels: () => pixels(found.file, found.type, sha) };
	};
	const hold: MediaShelf['hold'] = async (uses, derived = []) => {
		try {
			const home = await device();
			if (home === null) return true;
			const hashes = [
				...uses.map(({ ref }) => ref.slice('media:'.length)),
				...derived.flatMap(({ original, play, poster }) => [original, play, poster]).filter((sha) => sha !== null)
			];
			await holdMedia(home, hashes);
			for (const sha of new Set(hashes)) if (await locate((await homes()).visual, sha) === null) return false;
		} catch (error) {
			console.error('열린 문서의 매체를 표시하지 못했다', error);
		}
		return true;
	};
	return {
		serve: async (sha, range) => serveMedia(await homes(), sha, range),
		read: async (sha) => readMedia((await homes()).visual, sha),
		has: async (sha) => (await locate((await homes()).visual, sha)) !== null,
		verified: async (sha, meta) => {
			const { device, visual } = await homes();
			if (meta && isDocument(meta.type)) {
				const found = await documentFile(device, sha);
				if (found === null || (await orNull(lstat(found.file)))?.size !== meta.size) return false;
				const type = await verifiedType(found.file, sha, async () => (await locateDocument(device, sha))?.type ?? null);
				return type?.text === meta.type;
			}
			const found = await locate(visual, sha);
			if (found === null || (meta && (found.size.bytes !== meta.size || found.type.text !== meta.type))) return false;
			const { file, type } = found;
			return await verifiedType(file, sha, async () => await verify(file, type, sha) === sha ? type : null) !== null;
		},
		derived: (wanted) => derivedMedia(wanted, candidate),
		hold,
		openHeld: async (open) => {
			const first = await open();
			if (await hold(first.uses, first.derived)) return first;
			const again = await open();
			await hold(again.uses, again.derived);
			return again;
		},
		selectForBake: (wanted) => selectForBake(wanted, candidate)
	};
}
