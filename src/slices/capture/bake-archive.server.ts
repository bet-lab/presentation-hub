/** 빌더가 쓰는 fflate의 ZIP32만 읽는다. 전체 매체를 한꺼번에 메모리에 올리거나 임의의 경로·속성을 복원하지 않는다. */
import { createHash } from 'node:crypto';
import { createWriteStream, constants } from 'node:fs';
import { mkdir, open, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw, crc32 } from 'node:zlib';

const MEDIA = /^media\/([0-9a-f]{64})\.(?:mp4|webm|png|jpg|webp|avif|gif|svg|bin)$/;

/** ZIP 자체의 오류만 영구 판정으로 남긴다. 파일 열기·읽기·쓰기와 그 밖의 실행 오류는 다시 시도한다. */
const invalidArchive = (message: string) => Object.assign(new Error(message), { code: 'ERR_INVALID_BAKE_ARCHIVE' });

export function isInvalidBakeArchive(error: unknown): boolean {
	if (!(error instanceof Error) || !('code' in error)) return false;
	// inflateRaw가 잘못된 압축 데이터나 끝나기 전에 끊긴 스트림을 거절한 경우다.
	return error.code === 'ERR_INVALID_BAKE_ARCHIVE' || error.code === 'Z_DATA_ERROR' || error.code === 'Z_BUF_ERROR';
}

/** 빌더의 고정 길이 머리나 짧은 이름을 정확한 위치에서 읽는다. */
async function read(file: FileHandle, position: number, length: number): Promise<Buffer> {
	const bytes = Buffer.alloc(length);
	for (let offset = 0; offset < length;) {
		const { bytesRead } = await file.read(bytes, offset, length - offset, position + offset);
		if (!bytesRead) throw invalidArchive('ZIP이 중간에 끊겼다');
		offset += bytesRead;
	}
	return bytes;
}

/** 중앙 목록과 파일 머리·꼬리를 대조하고, 실제 바이트 수·CRC와 옆 매체의 해시까지 확인한다. */
async function extract(
	file: FileHandle, root: string, start: number, header: Buffer, name: string, signal: AbortSignal
): Promise<number> {
	const html = name === 'index.html';
	const hash = MEDIA.exec(name)?.[1];
	if (!html && !hash) throw invalidArchive('구운 ZIP에 허용되지 않은 파일 이름이 있다');
	const packed = header.readUInt32LE(20);
	const size = header.readUInt32LE(24);
	const method = html ? 8 : 0;
	if (header.readUInt16LE(10) !== method || (!html && size !== packed) || !packed || !size ||
		// 큰 옆 매체는 그대로 흘린다. HTML만 압축하며 빌더의 UTF-8 문서와 DEFLATE 범위로 제한한다.
		(html && (size > 2 ** 31 || size > 1032 * packed))) throw invalidArchive('구운 ZIP의 압축 방식이나 길이가 맞지 않다');
	const local = await read(file, start, 30 + name.length);
	const body = start + local.length;
	const end = body + packed;
	const footer = await read(file, end, 16);
	if (local.readUInt32LE(0) !== 0x04034b50 || local.readUInt16LE(6) !== 8 ||
		local.readUInt16LE(8) !== method || local.readUInt32LE(26) !== name.length ||
		local.toString('latin1', 30) !== name || footer.readUInt32LE(0) !== 0x08074b50 ||
		!footer.subarray(4).equals(header.subarray(16, 28))) throw invalidArchive('ZIP 파일의 머리·꼬리가 목록과 다르다');

	let length = 0;
	let checksum = 0;
	const digest = hash ? createHash('sha256') : null;
	const verify = new Transform({
		transform(chunk: Buffer, _, done) {
			length += chunk.length;
			if (length > size) return done(invalidArchive('ZIP에 적힌 크기를 넘었다'));
			checksum = crc32(chunk, checksum);
			digest?.update(chunk);
			done(null, chunk);
		}
	});
	await pipeline(
		file.createReadStream({ start: body, end: end - 1, autoClose: false }),
		html ? createInflateRaw() : new PassThrough(),
		verify,
		createWriteStream(join(root, name), { flags: 'wx', mode: 0o600 }),
		{ signal }
	);
	if (length !== size || checksum !== header.readUInt32LE(16) || digest?.digest('hex') !== hash) {
		throw invalidArchive('구운 ZIP의 바이트가 길이·CRC·매체 해시와 맞지 않다');
	}
	return end + footer.length;
}

/** 호출자가 만든 빈 전용 폴더에서만 쓴다. 실패·중단 때의 일부 파일까지 폴더째 회수할 책임은 호출자에게 있다. */
export async function unpackBake(path: string, root: string, signal: AbortSignal): Promise<string[]> {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size < 22 || stat.size > 0xffffffff) throw invalidArchive('빌더가 낸 ZIP32 파일이 아니다');
		const end = stat.size - 22;
		const footer = await read(file, end, 22);
		const count = footer.readUInt16LE(10);
		const central = footer.readUInt32LE(16);
		if (footer.readUInt32LE(0) !== 0x06054b50 || footer.readUInt32LE(4) || footer.readUInt16LE(20) ||
			count !== footer.readUInt16LE(8) || central + footer.readUInt32LE(12) !== end) throw invalidArchive('ZIP 목록이 잘못됐다');

		await mkdir(join(root, 'media'), { mode: 0o700 });
		const names = new Set<string>();
		let start = 0;
		let at = central;
		for (let i = 0; i < count; i++) {
			signal.throwIfAborted();
			const header = await read(file, at, 46);
			const length = header.readUInt16LE(28);
			// 암호화·확장 필드·주석·여러 디스크·파일 속성(링크 등)을 쓰지 않은, 순서대로 연속된 파일만 받는다.
			if (header.readUInt32LE(0) !== 0x02014b50 || header.readUInt16LE(8) ||
				length > 80 || !header.subarray(30, 42).equals(Buffer.alloc(12)) ||
				header.readUInt32LE(42) !== start) throw invalidArchive('빌더의 ZIP 항목이 아니다');
			const name = (await read(file, at + 46, length)).toString('latin1');
			if (names.has(name)) throw invalidArchive('ZIP에 같은 이름이 두 번 있다');
			names.add(name);
			start = await extract(file, root, start, header, name, signal);
			at += 46 + length;
		}
		if (start !== central || at !== end || !names.has('index.html')) throw invalidArchive('ZIP에 문서가 없거나 목록이 맞지 않다');
		return [...names];
	} finally {
		await file.close();
	}
}
