import { createHash } from 'node:crypto';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { hashedFormat, readDocumentFile } from '../../src/slices/media/document.server.ts';
import { isExtraction } from '../../src/slices/media/extraction.wire.ts';
import { InvalidMediaHash, MediaHash, MediaType, UnsupportedFormat } from '../../src/slices/media/media-hash.values.ts';

vi.mock('../../src/slices/media/extraction.wire.ts', { spy: true });

let folder: string;
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'hub-document-')); });
afterEach(async () => {
	vi.clearAllMocks();
	await rm(folder, { recursive: true, force: true });
});

const page = { page: 1, width: 1280, aspectRatio: 1.6, background: null, texts: [], fills: [], lines: [], images: [] };
const extraction = (height: number) => new TextEncoder().encode(JSON.stringify({ v: 1, pages: [{ ...page, height }] }));
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function read(path: string, sha256: string) {
	const hash = MediaHash.parse(sha256);
	if (hash instanceof InvalidMediaHash) throw new Error('시험 해시를 확인한다');
	const file = await open(path, 'r');
	try {
		return await readDocumentFile(file, hash);
	} finally {
		await file.close();
	}
}

test('같은 바이트의 형식은 한 번만 판정하고, 바이트의 해시는 읽을 때마다 확인한다', async () => {
	const path = join(folder, 'extraction');
	const bytes = extraction(800);
	const hash = digest(bytes);
	await writeFile(path, bytes);
	expect((await read(path, hash))?.type).toBe(MediaType.EXTRACTION);
	expect(digest((await read(path, hash))!.bytes)).toBe(hash);
	expect(isExtraction).toHaveBeenCalledTimes(1);

	// 기억한 해시의 자리에 길이가 같은 다른 문서가 놓여도 통과하지 못한다.
	await writeFile(path, extraction(801));
	expect(await read(path, hash)).toBeNull();
	await writeFile(path, bytes);
	expect((await read(path, hash))?.type).toBe(MediaType.EXTRACTION);
	expect(isExtraction).toHaveBeenCalledTimes(1);
});

test('통과하지 못한 판정은 기억하지 않는다', async () => {
	const bytes = extraction(810);
	vi.mocked(isExtraction).mockReturnValueOnce(false);
	expect(await hashedFormat(digest(bytes), bytes)).toBeInstanceOf(UnsupportedFormat);
	expect(await hashedFormat(digest(bytes), bytes)).toBe(MediaType.EXTRACTION);
	expect(isExtraction).toHaveBeenCalledTimes(2);
});

test('기억은 512개까지다. 오래 쓰지 않은 것부터 버리고 다시 판정한다', async () => {
	const [first, second, ...rest] = Array.from({ length: 513 }, (_, i) => extraction(1000 + i));
	const judge = (bytes: Uint8Array) => hashedFormat(digest(bytes), bytes);
	await judge(first);
	await judge(second);
	await judge(first);
	for (const bytes of rest) await judge(bytes);
	expect(isExtraction).toHaveBeenCalledTimes(513);
	await judge(first);
	expect(isExtraction).toHaveBeenCalledTimes(513);
	await judge(second);
	expect(isExtraction).toHaveBeenCalledTimes(514);
});
