/** 같은 실험에서 모은 영상·그림·문서가 작업 사본을 건드리지 않고 새 기기까지 가는지 확인한다. */
import { chmod, lstat, mkdir, readdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readLibraryAt } from '../../src/apps/library.server.ts';
import { gitText } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { cleanupMediaAndRefs } from '../../src/slices/content-landing/cleanup-refs.server.ts';
import {
	ENCODING, checkContentMedia, checkDeckMedia, cleanupDeviceMedia, downloadMedia, mediaTransferPlan,
	openDeviceMediaStore, openFolderMediaStore, openMediaShelf,
	prepareExperimentMedia, prepareReferenceMedia, readReferenceDocument, uploadMedia, verifyExperimentMedia,
	verifyMedia, verifyReferenceMedia, type DeckMediaJson, type PreparedReferenceMedia, type ReferenceMediaInput
} from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { quietLog, tempDir } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';
import { clip, deviceMedia, fakeMedia, metaAt, metaPath, objectAt, PNG_HEAD, sha256 } from '../helpers/media-add.ts';

let base: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
	const temp = await tempDir('ph-ref-media-');
	base = temp.dir;
	cleanup = temp.cleanup;
});
afterEach(async () => cleanup());

/** 각 기기에는 독립된 합성 Git 공용 폴더만 있다. */
async function machine(name: string, branch = 'experiment') {
	const root = join(base, name);
	await mkdir(root);
	await gitText(root, ['init', '-b', branch]);
	const ports = { readCheckout, report: quietLog };
	const prepare = (inputs: ReferenceMediaInput[]) =>
		prepareReferenceMedia({ contentDir: root, hubRoot: base, inputs, encoding: ENCODING }, ports);
	const verify = (plan: PreparedReferenceMedia) => verifyReferenceMedia(root, plan, readCheckout);
	const shelf = openMediaShelf({ contentRoot: root, hubRoot: base }, ports);
	const device = await openDeviceMediaStore(root, readCheckout);
	return { root, device, prepare, verify, shelf };
}

/** 외부 파일이나 사용자의 원본을 참조하지 않는다. 두 가지 PDF 참조표 형식을 만든다. */
async function documents(streams = true) {
	const pdf = await PDFDocument.create();
	pdf.addPage([1280, 720]).drawText('Test');
	const result = { v: 1, pages: [{
		page: 1, width: 1280, height: 720, aspectRatio: 16 / 9, background: null,
		texts: [], fills: [], lines: [], images: []
	}] };
	return [
		{ name: 'original.txt', bytes: await pdf.save({ useObjectStreams: streams }) },
		{ name: 'pages.jpg', bytes: Buffer.from(JSON.stringify(result, null, 2) + '\n') }
	];
}

/** 문법과 크기를 그대로 두고 PDF 판이나 JSON 끝의 공백만 바꾼다. */
function altered(bytes: Uint8Array) {
	const copy = Buffer.from(bytes);
	if (copy[0] === 0x25) copy[7] = '6'.charCodeAt(0);
	else copy[copy.length - 1] = 0x20;
	expect(sha256(copy)).not.toBe(sha256(bytes));
	return copy;
}

/** 실제 적용을 맡는 쪽과 같은 상대 경로에 검증이 끝난 메타·관계만 놓는다. */
async function apply(root: string, plan: PreparedReferenceMedia) {
	for (const { path, text } of plan.files) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	}
}

/** 같은 참고 항목의 PDF·추출 결과·쪽 그림을 실제 항목 검사와 매체 검사에 함께 넘긴다. */
async function reference() {
	const { root, prepare } = await machine('reference');
	const docs = await documents();
	const image = await sharp({ create: { width: 16, height: 9, channels: 3, background: 'white' } }).png().toBuffer();
	const plan = await prepare([...docs, { name: 'page.png', bytes: image }]);
	await apply(root, plan);
	const media = plan.added.map(({ ref }) => ref);
	const item = {
		v: 1, kind: 'deck', id: 'deck-one', title: '도입', media, tags: [], rights: { note: '직접 제작' },
		collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' },
		detail: { pdf: media[0], extraction: media[1], pages: [{ image: media[2] }] }
	};
	const file = 'library/items/deck-one.json';
	await mkdir(dirname(join(root, file)), { recursive: true });
	await writeFile(join(root, file), JSON.stringify(item));
	return { root, file, docs, hashes: media.map((ref) => ref.slice(6)) };
}

it('참고 항목과 덱이 같은 매체를 쓰면 문서 두 개를 쓴 덱의 구간만 거절한다', async () => {
	const { root, file, docs, hashes } = await reference();
	const library = await readLibraryAt(root);
	const roots = { contentRoot: root, hubRoot: base };
	const check = (decks: DeckMediaJson['decks']) =>
		checkContentMedia(roots, { decks, unreadable: [] }, library, { readCheckout });
	expect(await check([])).toMatchObject({ issues: [], items: 1, media: 3 });
	const media = hashes.map((hash, i) => ({ sha256: hash, segment: 'part-' + i }));
	const result = await check([{ id: 'one', media }]);
	expect(result.issues).toMatchObject([
		{ file: 'decks/one/deck.json', path: 'part-0', rule: 'media-format' },
		{ file: 'decks/one/deck.json', path: 'part-1', rule: 'media-format' }
	]);
	for (const [i, doc] of docs.entries()) {
		const path = objectAt(deviceMedia(root), hashes[i]);
		await writeFile(path, altered(doc.bytes));
		expect((await check([])).issues).toMatchObject([{ file, path: '/media/' + i, rule: 'media-missing' }]);
		await writeFile(path, doc.bytes);
	}
});

it('커밋에서 읽은 메타와 관계도 폴더에 펼친 것과 똑같이 판정한다', async () => {
	const { root, hashes } = await reference();
	const [, , image] = hashes;
	const library = await readLibraryAt(root);
	const roots = { contentRoot: root, hubRoot: base };
	const decks = { decks: [{ id: 'one', media: [{ sha256: image, segment: 'part-0' }] }], unreadable: [] };
	/** 폴더의 메타와 관계 파일을 커밋에서 읽은 꼴로 바꾼다. */
	const committed = async () => {
		const names = await readdir(join(root, 'media'), { recursive: true, withFileTypes: true });
		return Promise.all(names.filter((entry) => entry.isFile()).map(async (entry) => {
			const file = join(entry.parentPath, entry.name);
			const mode = (await lstat(file)).mode & 0o111 ? '100755' : '100644';
			return { path: relative(root, file), bytes: await readFile(file), mode };
		}));
	};
	const both = async () => {
		const read = await checkContentMedia(roots, decks, library, { readCheckout });
		expect(await checkContentMedia(roots, decks, library, { readCheckout, committed: await committed() })).toEqual(read);
		return read.issues.map(({ rule }) => rule);
	};
	expect(await both()).toEqual([]);

	const folder = join(root, 'media/derived', image);
	await mkdir(folder, { recursive: true });
	const other = 'e'.repeat(64);
	for (const [file, text] of [
		// 관계가 가리키는 매체의 메타가 없다
		[join(folder, 'webp.v1.' + other + '.json'), '{}'], [join(folder, '모르는 이름.json'), '{}'], [join(folder, 'inner/file.json'), '{}']
	]) {
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, text);
		expect(await both(), file).not.toEqual([]);
		await rm(folder, { recursive: true });
	}
	const meta = metaAt(root, image);
	const text = await readFile(meta, 'utf8');
	await chmod(meta, 0o755);
	expect(await both()).not.toEqual([]);
	await chmod(meta, 0o644);
	await writeFile(meta, text.replace('image/png', 'image/webp'));
	expect(await both()).not.toEqual([]);
	await unlink(meta);
	expect(await both()).not.toEqual([]);
	await writeFile(meta, text);
	expect(await both()).toEqual([]);
});

it('여러 매체를 함께 확인해도 문제는 덱과 항목에 적힌 차례로 알린다. 참고를 읽지 못한 문제가 있으면 그것부터 적는다', async () => {
	const { root } = await machine('order');
	const put = async (path: string, data: string | Uint8Array) => {
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, data);
	};
	// 앞에 적힌 큰 그림은 끝까지 읽어야 훼손을 안다. 뒤에 적힌 것은 메타가 없어 바로 안다.
	const hashes: string[] = [];
	for (const size of [24_000_000, 12_000_000, 2_000, 2_000, 2_000, 2_000]) {
		const bytes = fakeMedia(PNG_HEAD, size);
		const hash = sha256(bytes);
		hashes.push(hash);
		await put(objectAt(deviceMedia(root), hash), size > 2_000 ? altered(bytes) : bytes);
		if (size > 2_000) await put(metaAt(root, hash), JSON.stringify({ sha256: hash, size: bytes.length, type: 'image/png' }));
	}
	const check = (library: Parameters<typeof checkContentMedia>[2]) => checkContentMedia(
		{ contentRoot: root, hubRoot: base },
		{ decks: [{ id: 'one', media: hashes.map((hash, i) => ({ sha256: hash, segment: 'part-' + i })) }], unreadable: [] },
		library, { readCheckout }
	);
	const listed = ({ issues }: Awaited<ReturnType<typeof check>>) => issues.map(({ path, rule }) => path + ' ' + rule);
	const result = await check({ ok: true, mediaUses: [], value: { items: [{ id: 'all', media: hashes.map((hash) => 'media:' + hash) }] } });
	expect(listed(result)).toEqual([
		'part-0 media-missing', '/media/0 media-missing', 'part-1 media-missing', '/media/1 media-missing',
		...[2, 3, 4, 5].map((i) => `/media/${i} media-meta-missing`)
	]);
	expect(result.missing.map(({ segment }) => segment)).toEqual(['part-2', 'part-3', 'part-4', 'part-5']);
	const unread = { file: 'library/items/all.json', path: '/title', rule: 'missing', message: '제목이 없다' };
	expect(listed(await check({ ok: false, issues: [unread] }))).toEqual(['/title missing', 'part-0 media-missing', 'part-1 media-missing']);
});

it('참조와 등록 메타가 사라진 온전한 문서만 정리하고 훼손된 문서와 출처 불명 파일은 남긴다', async () => {
	const { root, file, docs, hashes } = await reference();
	const commonDir = join(root, '.git');
	const live = { root, commonDir, gitDir: commonDir, branch: 'main' };
	const now = Date.now() + 60_000;
	const run = () => inWriteQueue(() => cleanupMediaAndRefs(live, {
		plan: mediaTransferPlan, cleanupDeviceMedia, protectedDropRefs: () => new Set(),
		async readDropArchive() { throw new Error('이 기기에는 보관 참조가 없다.'); }
	}, { now: () => now, retentionMs: 30_000 }));
	await gitText(root, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
	await gitText(root, ['add', 'library', 'media']);
	await gitText(root, ['commit', '-m', '참고 항목과 매체 등록']);
	const paths = hashes.slice(0, 2).map((hash) => objectAt(deviceMedia(root), hash));
	// 훼손된 파일은 문법이 맞고 해시만 다르다. 출처 불명 파일은 이름과 해시까지 맞는다.
	const preserved = new Map<string, Buffer>();
	for (const { bytes } of docs) preserved.set(sha256(altered(bytes)), Buffer.from(bytes));
	for (const bytes of [Buffer.from('%PDF-1.7\n'), Buffer.from('{"title":"private"}')]) {
		preserved.set(sha256(bytes), bytes);
	}
	for (const [hash, bytes] of preserved) {
		const path = objectAt(deviceMedia(root), hash);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, bytes);
	}
	expect(await run()).toEqual([]);
	await unlink(join(root, file));
	await gitText(root, ['commit', '-am', '항목을 지워도 등록한 매체는 유지']);
	expect(await run()).toEqual([]);
	for (const [i, path] of paths.entries()) {
		expect(await readFile(path)).toEqual(Buffer.from(docs[i].bytes));
		await unlink(metaAt(root, hashes[i]));
	}
	await gitText(root, ['commit', '-am', '문서 두 개의 등록 해제']);
	const deleted = await run();
	const expected = hashes.slice(0, 2).map((hash) => 'objects/' + hash.slice(0, 2) + '/' + hash);
	expect(deleted.map(({ name }) => name).sort()).toEqual(expected.sort());
	for (const path of paths) await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
	for (const [hash, bytes] of preserved) expect(await readFile(objectAt(deviceMedia(root), hash))).toEqual(bytes);
	expect(await run()).toEqual([]);
});

it('빌드한 허브도 PDF 워커를 찾아 문서 원본을 그대로 내려준다', async () => {
	const { root, prepare } = await machine('http');
	const docs = await documents();
	const plan = await prepare(docs);
	await apply(root, plan);
	const hub = await startHub({ content: root });
	try {
		for (const [i, doc] of docs.entries()) {
			const response = await fetch(`${hub.url}/media/${sha256(doc.bytes)}`);
			expect(response.status, hub.output()).toBe(200);
			expect(response.headers.get('content-type')).toBe(plan.added[i].type);
			expect(response.headers.get('content-disposition')).toBe('attachment');
			expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from(doc.bytes));
		}
	} finally {
		await hub.close();
	}
});

it('한 계획에서 영상과 그림만 파생본을 만든다. 다른 기기는 원본 경로 없이 문서를 다시 읽는다', async () => {
	const a = await machine('a');
	const b = await machine('b');
	const docs = await documents();
	const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: 'blue' } }).png().toBuffer();
	const video = await clip(base, ['0x3366cc']);
	const inputs = [
		...docs, { name: 'one.pdf', bytes: image }, { name: 'movie.json', bytes: video }, { ...docs[0], name: 'other' }
	];
	const types = ['application/pdf', 'application/json', 'image/png', 'video/mp4', 'application/pdf'];
	const plan = await a.prepare(inputs);
	expect(plan.added).toEqual(inputs.map(({ name, bytes }, i) => ({
		name, ref: 'media:' + sha256(bytes), type: types[i], size: bytes.length
	})));
	expect(await readdir(a.root)).toEqual(['.git']);
	await a.verify(plan);
	await expect(verifyExperimentMedia(a.root, plan, readCheckout)).rejects.toThrow();
	const hashes = inputs.map(({ bytes }) => sha256(bytes));
	const paths = plan.files.map(({ path }) => path);
	expect(new Set(paths).size).toBe(paths.length);
	const relations = paths.filter((path) => path.startsWith('media/derived/'));
	expect(relations).toHaveLength(4);
	for (const [index, role] of [[2, 'webp'], [2, 'avif'], [3, 'play'], [3, 'poster']] as const) {
		expect(relations.some((p) => p.startsWith(`media/derived/${hashes[index]}/${role}.v`))).toBe(true);
	}
	const files = plan.files.map(({ path, text }) => ({ path, mode: '100644', bytes: Buffer.from(text) }));
	const objects = mediaTransferPlan(files, hashes);
	expect(objects).toHaveLength(8);
	expect(await a.device.list()).toEqual(objects.map((item) => item.sha256));
	await expect(b.verify(plan)).rejects.toThrow();
	const folder = join(base, 'store');
	await mkdir(folder);
	const remote = await openFolderMediaStore(folder);
	await uploadMedia(objects, { device: a.device, remote });
	await downloadMedia(objects, { device: b.device, remote });
	await b.verify(plan);
	await apply(b.root, plan);
	for (const [i, doc] of docs.entries()) {
		const hash = hashes[i];
		const meta = JSON.parse(await readFile(metaAt(b.root, hash), 'utf8'));
		expect(meta).toEqual({ sha256: hash, type: types[i], size: doc.bytes.length });
		const result = await readReferenceDocument(b.root, plan.added[i].ref, readCheckout);
		expect(result.type).toBe(types[i]);
		expect(Buffer.from(result.bytes)).toEqual(Buffer.from(doc.bytes));
		expect(await b.shelf.verified(hash, meta)).toBe(true);
		expect(await b.shelf.verified(hash, { ...meta, size: meta.size - 1 })).toBe(false);
		expect(await b.shelf.verified(hash, { ...meta, type: 'image/png' })).toBe(false);
		expect(await b.shelf.verified(hash)).toBe(false);
		const served = await b.shelf.serve(hash, null);
		expect(served.status).toBe(200);
		expect(served.headers.get('content-type')).toBe(types[i]);
		expect(served.headers.get('content-disposition')).toBe('attachment');
		expect(served.headers.get('x-content-type-options')).toBe('nosniff');
		expect(served.headers.get('cache-control')).toContain('no-store');
		expect(Buffer.from(await served.arrayBuffer())).toEqual(Buffer.from(doc.bytes));
		const range = await b.shelf.serve(hash, 'bytes=1-5');
		expect(range.status).toBe(206);
		expect(Buffer.from(await range.arrayBuffer())).toEqual(Buffer.from(doc.bytes.subarray(1, 6)));
		expect(await b.shelf.read(hash)).toBeNull();
	}
	expect((await checkDeckMedia({
		contentRoot: b.root, hubRoot: base, verifyBytes: true,
		decks: { unreadable: [], decks: [{ id: 'deck', media: hashes.slice(0, 4).map((sha256) => ({ segment: null, sha256 })) }] }
	}, { readCheckout })).missing.map((entry) => entry.sha256)).toEqual(hashes.slice(0, 2));
	await expect(readReferenceDocument(b.root, plan.added[2].ref, readCheckout)).rejects.toThrow();
	expect((await b.prepare(inputs)).files).toEqual(plan.files);
});

it('문서 입력·관계·메타가 잘못되면 공개하지 않는다. 기존 실험 등록은 문서를 받지 않는다', async () => {
	const { root, prepare, verify, device } = await machine('a');
	const docs = await documents(false);
	const live = await machine('live', 'main');
	await expect(live.prepare(docs)).rejects.toThrow();
	await expect(prepare([])).rejects.toThrow();
	for (const bad of [
		{ name: '../file', bytes: docs[1].bytes }, { name: 'deck.pdf', bytes: Buffer.from('%PDF-1.7\n') },
		{ name: 'deck.json', bytes: Buffer.from('{"v":1,"pages":[{}]}') }
	]) await expect(prepare([docs[0], bad])).rejects.toThrow();
	expect(await device.list()).toEqual([]);
	for (const { name, bytes } of docs) {
		const file = join(base, name);
		await writeFile(file, bytes);
		await expect(prepareExperimentMedia({
			contentDir: root, hubRoot: base, files: [file], encoding: ENCODING
		}, { readCheckout, report: quietLog })).rejects.toThrow();
	}
	const plan = await prepare(docs);
	await verify(plan);
	const [first, second] = plan.added;
	const [meta, other] = plan.files;
	const from = first.ref.slice(6);
	const to = second.ref.slice(6);
	const relation = { path: `media/derived/${from}/webp.v1.${to}.json`, text: '{}\n' };
	for (const bad of [
		{ ...plan, files: [other] }, { ...plan, files: [meta, meta, other] }, { ...plan, files: [...plan.files, relation] },
		{ ...plan, files: [{ ...meta, text: meta.text.replace('application/pdf', 'application/json') }, other] },
		{ ...plan, added: [first] }, { ...plan, added: [{ ...first, size: first.size + 1 }, second] },
		{ ...plan, added: [{ ...first, name: '/tmp/path' }, second] }
	]) await expect(verify(bad)).rejects.toThrow();
	expect(await readdir(root)).toEqual(['.git']);
});

it('누락과 같은 길이의 훼손을 재측정·동기화·응답에서 검출하고 작업 트리의 대체 파일은 내주지 않는다', async () => {
	const { root, device, prepare, verify, shelf } = await machine('a');
	const docs = await documents();
	const plan = await prepare(docs);
	await apply(root, plan);
	const objects = mediaTransferPlan(plan.files.map(({ path, text }) => ({ path, mode: '100644', bytes: Buffer.from(text) })));
	for (const [i, { bytes }] of docs.entries()) {
		const ref = plan.added[i].ref;
		const hash = sha256(bytes);
		const object = objectAt(deviceMedia(root), hash);
		const copy = objectAt(join(root, 'media'), hash);
		const read = () => readReferenceDocument(root, ref, readCheckout);
		await mkdir(dirname(copy), { recursive: true });
		await writeFile(copy, bytes);
		const meta = join(root, metaPath(hash));
		const original = await readFile(meta);
		await writeFile(meta, '{}');
		await expect(read()).rejects.toThrow();
		await unlink(meta);
		await expect(read()).rejects.toThrow();
		await writeFile(meta, original);
		await writeFile(object, altered(bytes));
		await expect(read()).rejects.toThrow();
		await expect(verify(plan)).rejects.toThrow();
		await expect(verifyMedia(objects, device)).rejects.toThrow();
		expect((await shelf.serve(hash, null)).status).toBe(404);
		await unlink(object);
		await expect(read()).rejects.toThrow();
		expect((await shelf.serve(hash, null)).status).toBe(404);
		await symlink(copy, object);
		await expect(read()).rejects.toThrow();
		expect((await shelf.serve(hash, null)).status).toBe(404);
		await unlink(object);
		await writeFile(object, bytes);
	}
	const arbitrary = Buffer.from('{"v":1,"title":"private","marks":{"note":"private"}}');
	const file = objectAt(deviceMedia(root), sha256(arbitrary));
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, arbitrary);
	expect((await shelf.serve(sha256(arbitrary), null)).status).toBe(404);
});
