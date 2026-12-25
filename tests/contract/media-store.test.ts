/** 폴더, 콘텐츠의 Git 원격과 시험용 메모리에 똑같은 네 연산과 전송을 적용한다. */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openFolderMediaStore } from '../../src/slices/media/store-folder.server.ts';
import { openGitMediaStore } from '../../src/slices/media/store-git.server.ts';
import { createMemoryMediaStore } from '../../src/slices/media/store-memory.server.ts';
import type { MediaObjectJson, MediaStore } from '../../src/slices/media/store.server.ts';
import { downloadMedia, uploadMedia, verifyMedia } from '../../src/slices/media/transfer.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const a = Buffer.from('<svg/>');
const b = Buffer.from('<svg>문자</svg>');
const meta = (data: Buffer, type = 'image/svg+xml'): MediaObjectJson => ({
	sha256: createHash('sha256').update(data).digest('hex'), size: data.length, type
});

async function* pieces(data: Buffer) {
	yield data.subarray(0, 1);
	yield data.subarray(1);
}

async function read(store: MediaStore, object: MediaObjectJson): Promise<Buffer> {
	const chunks = [];
	for await (const chunk of store.get(object)) chunks.push(chunk);
	return Buffer.concat(chunks);
}

/** 이 기기의 bare 저장소를 원격으로 둔 빈 콘텐츠 저장소에서 연다. 묶어 나르는 길은 따로 시험하므로 네 연산만 남긴다. */
async function gitStore(dir: string, format: string): Promise<MediaStore> {
	const git = gitIn(dir);
	await git('init', '--quiet', '--bare', '--object-format=' + format, 'remote.git');
	await git('init', '--quiet', '--object-format=' + format, 'content');
	const root = join(dir, 'content');
	await gitIn(root)('remote', 'add', 'origin', join(dir, 'remote.git'));
	const { has, put, get, list } = await openGitMediaStore(root, 'origin');
	return { has, put, get, list };
}

describe.each(['폴더', '메모리', 'Git 원격 sha1', 'Git 원격 sha256'])('매체 저장소 계약 · %s', (name) => {
	let store: MediaStore;
	let cleanup: () => Promise<void>;
	beforeEach(async () => {
		const tmp = await tempDir('ph-media-store-');
		cleanup = tmp.cleanup;
		store = name === '폴더' ? await openFolderMediaStore(tmp.dir) : name === '메모리' ? createMemoryMediaStore()
			: await gitStore(tmp.dir, name.split(' ').at(-1) ?? '');
	});
	afterEach(async () => cleanup());

	it('있는가·넣기·받기·목록의 순서와 입출력 바이트의 독립성을 지킨다', async () => {
		expect(await store.list()).toEqual([]);
		expect(await store.has(meta(a).sha256)).toBe(false);
		await expect(read(store, meta(a))).rejects.toThrow(meta(a).sha256);
		const source = Buffer.from(a);
		await store.put(meta(a), pieces(source));
		source.fill(0);
		expect(await store.has(meta(a).sha256)).toBe(true);
		for await (const chunk of store.get(meta(a))) chunk.fill(0);
		expect(await read(store, meta(a))).toEqual(a);
		await store.put(meta(b), pieces(b));
		await store.put(meta(a), pieces(a));
		expect(await store.list()).toEqual([meta(a).sha256, meta(b).sha256].sort());
	});

	it('잘못된 해시·길이·형식과 잘린 전송은 보이지 않는다. 있던 파일도 덮지 않는다', async () => {
		const bad = { ...meta(a), sha256: '../' + 'a'.repeat(64) };
		await expect(store.has(bad.sha256)).rejects.toThrow();
		for (const object of [
			bad, { ...meta(a), sha256: meta(a).sha256.toUpperCase() }, meta(a, 'image/png'),
			...[a.length - 1, a.length + 1, 0, -1, 1.2, Infinity, Number.MAX_SAFE_INTEGER + 1].map((size) => ({ ...meta(a), size }))
		]) {
			await expect(store.put(object, pieces(a))).rejects.toThrow();
			await expect(read(store, object)).rejects.toThrow();
		}
		async function* cut() {
			yield a;
			throw new Error('마지막 응답 분실');
		}
		await expect(store.put(meta(a), cut())).rejects.toThrow('마지막 응답 분실');
		await expect(store.put(meta(a), pieces(Buffer.from('<sgv/>')))).rejects.toThrow();
		expect(await store.list()).toEqual([]);
		await store.put(meta(a), pieces(a));
		await expect(store.put(meta(a), pieces(b))).rejects.toThrow();
		await expect(read(store, meta(a, 'image/jpeg'))).rejects.toThrow();
		await expect(read(store, { ...meta(a), size: a.length + 1 })).rejects.toThrow();
		expect(await read(store, meta(a))).toEqual(a);
	});

	it('끝까지 받기 전에는 없고 동시에 넣어도 같은 파일 하나만 남는다', async () => {
		async function* during() {
			yield a;
			expect(await store.has(meta(a).sha256)).toBe(false);
			expect(await store.list()).toEqual([]);
		}
		await store.put(meta(a), during());
		await Promise.all(Array.from({ length: 8 }, () => store.put(meta(b), pieces(b))));
		expect(await read(store, meta(b))).toEqual(b);
		expect(await store.list()).toHaveLength(2);
	});

	it('참고용 PDF와 JSON은 발표 형식과 별개로 저장하고 검증한다', async () => {
		const pdf = await PDFDocument.create();
		pdf.addPage([1280, 720]);
		const json = JSON.stringify({ v: 1, pages: [{
			page: 1, width: 1280, height: 720, aspectRatio: 16 / 9, background: null,
			texts: [], fills: [], lines: [], images: []
		}] });
		for (const [bytes, type] of [
			[Buffer.from(await pdf.save()), 'application/pdf'], [Buffer.from(json), 'application/json']
		] as const) {
			const object = meta(bytes, type);
			await store.put(object, pieces(bytes));
			await verifyMedia([object], store);
			expect(await read(store, object)).toEqual(bytes);
		}
	});

	it('해시와 크기가 맞아도 PDF 머리글 한 줄과 추출 결과가 아닌 JSON은 등록하지 않는다', async () => {
		for (const [data, type] of [['%PDF-1.7\n', 'application/pdf'], ['{"text":"자료"}', 'application/json']]) {
			const bytes = Buffer.from(data);
			const object = meta(bytes, type);
			await expect(store.put(object, pieces(bytes))).rejects.toThrow(object.sha256);
			expect(await store.has(object.sha256)).toBe(false);
		}
		expect(await store.list()).toEqual([]);
	});

	it('묶음을 올리고 일부만 받은 뒤 재개한다. 빠진 목록에 기대지 않고 이미 받은 것은 다시 받지 않는다', async () => {
		const writer = createMemoryMediaStore();
		const device = createMemoryMediaStore();
		await writer.put(meta(a), pieces(a));
		await writer.put(meta(b), pieces(b));
		const objects = [meta(a), meta(a), meta(b)];
		const reads: string[] = [];
		let cut = true;
		const remote: MediaStore = {
			...store,
			list: async () => [],
			get: (object) => {
				reads.push(object.sha256);
				if (cut && object.sha256 === meta(b).sha256) throw new Error('연결 끊김');
				return store.get(object);
			}
		};
		await uploadMedia(objects, { device: writer, remote: store });
		expect(await store.list()).toHaveLength(2);
		await expect(downloadMedia(objects, { device, remote })).rejects.toThrow('연결 끊김');
		expect(await device.list()).toEqual([meta(a).sha256]);
		cut = false;
		await downloadMedia(objects, { device, remote });
		expect(reads).toEqual([meta(a).sha256, meta(b).sha256, meta(b).sha256]);
		await verifyMedia(objects, device);
		expect(await read(device, meta(b))).toEqual(b);
	});

	it('서로 다른 메타는 시작 전에, 무응답 쓰기와 손상된 읽기는 마지막 대조에서 검출한다', async () => {
		const device = createMemoryMediaStore();
		await device.put(meta(a), pieces(a));
		const ports = { device, remote: store };
		await expect(uploadMedia([meta(a), { ...meta(a), size: 1 }], ports)).rejects.toThrow();
		expect(await store.list()).toEqual([]);
		await expect(uploadMedia([meta(a)], { device, remote: { ...store, put: async () => {} } })).rejects.toThrow();
		await uploadMedia([meta(a)], ports);
		const damaged = { ...store, get: () => pieces(Buffer.from('<sgv/>')) };
		await expect(uploadMedia([meta(a)], { device, remote: damaged })).rejects.toThrow(meta(a).sha256);
	});
});
