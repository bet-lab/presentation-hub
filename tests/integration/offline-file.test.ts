/** 라이브가 구워 둔 HTML 파일을 내려받는 주소. 실제 빌더와 보관 폴더를 쓰고 브라우저 비교 결과만 고정한다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readlink, rename, symlink, truncate, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { expect, it, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import { rewriteBakedData } from '../../src/slices/bake/index.server.ts';
import { unpackBake } from '../../src/slices/capture/bake-archive.server.ts';
import { bakeCandidates, objectHomes, openMediaShelf } from '../../src/slices/media/index.server.ts';
import { createLiveBakes, withoutNotes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { zipWithoutNotes } from '../../src/slices/stage-build/zip-without-notes.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';

const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
// 실제로 굽는다. 기기가 바쁘면 한 번에 40초를 넘기도 한다
const wait = { timeout: 120_000 };
const SECRET = '보관 폴더 밖의 글';

/** 두 번째 자리가 다르다고 답하게 할 수 있는 비교 결과 */
const compare = (broken: () => boolean): LiveVerifier['compare'] => async ({ segmentIds }) => {
	const checks = segmentIds.flatMap((segmentId, stop) => (['hub', 'inline', 'folder'] as const).flatMap((format) => {
		const check = { format, segmentId, stop, pixels: 0, channel: 0 };
		return [{ ...check, phase: 'repaint' as const }, ...(format === 'hub' ? [] : [{ ...check, phase: 'compare' as const }])];
	}));
	const failures = broken()
		? [{ format: 'inline' as const, phase: 'compare' as const, stop: 0, segmentId: segmentIds[0] ?? '', message: '다르다', pixels: 9, channel: 9, evidence: null }]
		: [];
	return { ok: failures.length === 0, version, checks, failures };
};

const deck = (id: string, title: string, scene = 'title') => deckJson({
	id, title,
	segments: [{ id: 'intro', scene, sceneVersion: 1, seed: 1, props: scene === 'title' ? { title } : { name: title, note: '설명' }, beats: [], notes: title + '의 노트' }]
});

/** 덱 하나를 굽고 받을 수 있게 된 라이브 */
async function start({ onTestFinished }: TestContext, scene?: string) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-offline-file-');
	onTestFinished(tmp.cleanup);
	const roots = { hubRoot: HUB, contentRoot: content.root };
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	await rename(join(content.root, 'decks'), join(content.root, 'unused'));
	await putDeck(content.root, 'talk', deck('talk', '첫 판', scene));
	const shelf = openMediaShelf(roots, { readCheckout });
	const verdict = { broken: false };
	const live = createLiveBakes({
		...roots, ...bakePorts, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir, origin: 'http://localhost',
		skipBake: false, watchMode: 'poll',
		objectHomes: () => objectHomes(roots, readCheckout),
		list: (scenes) => listDecks({ contentRoot: content.root, scenes }),
		candidates: (uses) => bakeCandidates(content.root, uses),
		select: (uses) => shelf.selectForBake({ contentRoot: content.root, uses }),
		derived: (uses) => shelf.derived({ contentRoot: content.root, uses }),
		verified: shelf.verified,
		withoutNotes: async (html) => rewriteBakedData(html, withoutNotes),
		verifier: { version: async () => version, compare: compare(() => verdict.broken), close: async () => {} },
		publish: () => {}
	});
	onTestFinished(() => live.close());
	const state = async () => (await live.decks()).decks[0]?.bake.state;
	return { live, verdict, state, tmp: tmp.dir, contentRoot: content.root, dir: join(dataDir, 'bakes/talk'), file: join(content.root, 'decks/talk/deck.json') };
}

it('굽기를 마친 덱의 파일을 그대로 내려주고, 덱을 고치면 새로 구울 때까지 앞 파일을 주지 않는다', { timeout: 400_000 }, async (ctx) => {
	const { live, verdict, state, dir, file } = await start(ctx);
	await expect.poll(state, wait).toBe('ready');
	const current = await live.decks();
	expect((await live.offline('talk', { run: 'short' })).status).toBe(400);
	expect((await live.offline('talk', { tag: '이전 판' })).status).toBe(412);
	expect((await live.offline('talk', { generation: '이전 세대' })).status).toBe(412);
	const first = await live.offline('talk', { tag: current.decks[0].tag, generation: current.generation });
	expect(first.status).toBe(200);
	expect(Object.fromEntries(first.headers)).toMatchObject({
		'content-disposition': 'attachment; filename="talk.html"',
		'content-type': 'application/octet-stream',
		'cache-control': 'no-store',
		'x-content-type-options': 'nosniff'
	});
	const bytes = Buffer.from(await first.arrayBuffer());
	expect(first.headers.get('content-length')).toBe(String(bytes.length));
	expect(bytes.equals(await readFile(join(dir, 'latest/deck.html')))).toBe(true);
	// 파일에는 발표자 노트가 들어 있다. 화면이 받기 전에 그렇게 알리는 근거다
	expect(bytes.toString('utf8')).toContain('첫 판의 노트');
	// 노트를 빼도 이름과 화면의 글, 실행 코드는 같다. 구워 둔 파일은 그대로 둔다
	const silent = await live.offline('talk', { notes: false });
	expect([silent.status, silent.headers.get('content-disposition')]).toEqual([200, 'attachment; filename="talk.html"']);
	const quiet = Buffer.from(await silent.arrayBuffer());
	expect(silent.headers.get('content-length')).toBe(String(quiet.length));
	expect(quiet.includes('의 노트')).toBe(false);
	expect(quiet.includes('첫 판')).toBe(true);
	const code = (html: Buffer) => html.subarray(html.indexOf('<script type="module">'));
	expect(code(quiet).equals(code(bytes))).toBe(true);
	expect(bytes.equals(await readFile(join(dir, 'latest/deck.html')))).toBe(true);

	// ZIP 도 구워 둔 파일 그대로이고, 노트를 빼면 그 안의 HTML 에서 빠진다
	const packed = await live.offline('talk', { zip: true });
	expect([packed.status, packed.headers.get('content-disposition')]).toEqual([200, 'attachment; filename="talk.zip"']);
	const zip = Buffer.from(await packed.arrayBuffer());
	expect(packed.headers.get('content-length')).toBe(String(zip.length));
	expect(zip.equals(await readFile(join(dir, 'latest/deck.zip')))).toBe(true);
	const silentZip = await live.offline('talk', { zip: true, notes: false });
	expect([silentZip.status, silentZip.headers.get('content-disposition')]).toEqual([200, 'attachment; filename="talk.zip"']);
	const page = (bytes: Uint8Array) => Buffer.from(unzipSync(bytes)['index.html'] ?? []);
	expect(page(zip).includes('첫 판의 노트')).toBe(true);
	const quietPage = page(new Uint8Array(await silentZip.arrayBuffer()));
	expect([quietPage.includes('의 노트'), quietPage.includes('첫 판')]).toEqual([false, true]);

	await writeFile(file, deck('talk', '둘째 판'));
	const during = await live.offline('talk');
	expect(during.status).toBe(409);
	expect(await during.text()).not.toContain('첫 판');
	expect((await live.offline('talk', { notes: false })).status).toBe(409);
	expect((await live.offline('talk', { zip: true })).status).toBe(409);
	await expect.poll(state, wait).toBe('ready');
	expect(await (await live.offline('talk')).text()).toContain('둘째 판의 노트');

	verdict.broken = true;
	await writeFile(file, deck('talk', '셋째 판'));
	await expect.poll(state, wait).toBe('failed');
	expect((await live.offline('talk')).status).toBe(409);
});

it('자리 표시가 남은 덱도 허브와 같은 화면으로 구웠으면 내려준다', { timeout: 400_000 }, async (ctx) => {
	const { live, state } = await start(ctx, 'placeholder');
	await expect.poll(state, wait).toBe('placeholder');
	expect(await (await live.offline('talk')).text()).toContain('첫 판의 노트');
});

it('목록에 없는 이름과 보관 폴더 밖을 가리키는 이름은 404이고, 바꿔치기한 파일과 링크는 내려주지 않는다', { timeout: 400_000 }, async (ctx) => {
	const { live, state, dir, tmp } = await start(ctx);
	await expect.poll(state, wait).toBe('ready');
	const outside = join(tmp, 'outside');
	await mkdir(join(outside, 'latest'), { recursive: true });
	await writeFile(join(outside, 'latest/deck.html'), SECRET);
	for (const id of ['', '.', '..', '../talk', '../../outside', 'talk/../talk', 'talk/latest', 'TALK', 'talk\0', 'missing', '__proto__']) {
		expect((await live.offline(id)).status, JSON.stringify(id)).toBe(404);
	}

	// 받다가 그만두어도 다음 받기는 처음부터 온다
	const left = (await live.offline('talk')).body!.getReader();
	expect((await left.read()).value?.length).toBeGreaterThan(0);
	await left.cancel();

	// 판정한 파일을 밖으로 가는 링크로 바꾼다. 링크를 따라가지 않고, 다시 구운 뒤에만 내려준다
	const html = join(dir, 'latest/deck.html');
	const late = await live.offline('talk');
	expect(late.status).toBe(200);
	await unlink(html);
	await symlink(join(outside, 'latest/deck.html'), html);
	const swapped = await live.offline('talk');
	expect(swapped.status).toBe(409);
	expect(await swapped.text()).not.toContain(SECRET);
	// 바꾸기 전에 답했어도 아직 읽지 않았으면 바뀐 파일을 내지 않고 끊는다
	await expect(late.text()).rejects.toThrow();
	await expect.poll(state, wait).toBe('ready');
	expect(await (await live.offline('talk')).text()).toContain('첫 판의 노트');

	// 게시 링크가 이 허브의 것이 아닌 폴더를 가리킨다
	const pointer = join(dir, '.current');
	const name = await readlink(pointer);
	await unlink(pointer);
	await symlink(outside, pointer);
	const foreign = await live.offline('talk');
	expect(foreign.status).toBe(409);
	expect(await foreign.text()).not.toContain(SECRET);
	await unlink(pointer);
	await symlink(name, pointer);

	// 내려주는 사이에 파일이 잘리면 끝난 것처럼 닫지 않고 끊는다
	await expect.poll(state, wait).toBe('ready');
	const cut = (await live.offline('talk')).body!.getReader();
	expect((await cut.read()).done).toBe(false);
	await truncate(join(dir, 'latest/deck.html'), 200_000);
	await expect((async () => { while (!(await cut.read()).done); })()).rejects.toThrow('잘렸다');
});

it('라이브에만 있는 주소이고, 아직 만들지 않은 덱은 409, 없는 덱은 404다', { timeout: 120_000 }, async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const hub = await startHub({ content: content.root });
	onTestFinished(hub.close);
	const read = async (path: string) => {
		const res = await fetch(hub.url + path);
		return { status: res.status, attachment: res.headers.get('content-disposition'), text: await res.text() };
	};
	expect(await read('/decks/demo/offline')).toMatchObject({ status: 409, attachment: null });
	expect((await read('/decks/missing/offline')).status).toBe(404);
	const escaped = await read('/decks/..%2F..%2Fpackage.json/offline');
	expect(escaped).toMatchObject({ status: 404, attachment: null });
	expect((await read('/w/draft/decks/demo/offline')).status).toBe(404);
});

/** 빌더처럼 HTML 만 압축하고 매체는 그대로 흘려 묶은 ZIP */
function packed(files: readonly (readonly [string, Uint8Array])[]): Buffer {
	const chunks: Uint8Array[] = [];
	const zip = new Zip((error, bytes) => {
		if (error) throw error;
		chunks.push(bytes);
	});
	for (const [name, bytes] of files) {
		const input = name === 'index.html' ? new ZipDeflate(name) : new ZipPassThrough(name);
		zip.add(input);
		input.push(bytes, true);
	}
	zip.end();
	return Buffer.concat(chunks);
}

it('ZIP 에서는 HTML 만 바꾸고 매체는 이름과 바이트를 그대로 옮기며, 매체를 메모리에 모으지 않는다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-quiet-zip-');
	onTestFinished(tmp.cleanup);
	const media = [Buffer.alloc(300_000, 'PK\x07\x08PK\x01\x02'), Buffer.from([0, 255, 1])]
		.map((bytes): [string, Buffer] => [`media/${createHash('sha256').update(bytes).digest('hex')}.mp4`, bytes]);
	const loud = Buffer.from('노트가 든 글'.repeat(50));
	for (const at of [0, 1, 2]) {
		const files = media.toSpliced(at, 0, ['index.html', loud]);
		const zip = packed(files);
		const read: number[] = [];
		const file = {
			size: zip.length,
			async *slice(start: number, end: number) {
				read.push(end - start);
				yield zip.subarray(start, end);
			}
		};
		for (const text of ['노트를 뺀 글', '노트를 뺀 글'.repeat(400)]) {
			const silent = await zipWithoutNotes(file, async (html) => {
				expect(Buffer.from(html).equals(loud)).toBe(true);
				return Buffer.from(text);
			});
			// 받기 시작하기 전에는 목록과 HTML 만 읽는다
			expect(read.splice(0).reduce((sum, length) => sum + length, 0)).toBeLessThan(1000);
			const parts: Uint8Array[] = [];
			for await (const part of silent?.bytes ?? []) parts.push(part);
			read.length = 0;
			const whole = Buffer.concat(parts);
			expect(whole.length).toBe(silent?.size);
			// 자동 굽기가 쓰는 엄격한 판독기로 머리·꼬리·목록·CRC·매체 해시를 모두 대조한다
			const path = join(tmp.dir, `${at}-${text.length}.zip`);
			const out = join(tmp.dir, `${at}-${text.length}`);
			await writeFile(path, whole);
			await mkdir(out);
			expect(await unpackBake(path, out, new AbortController().signal)).toEqual(files.map(([name]) => name));
			expect(await readFile(join(out, 'index.html'), 'utf8')).toBe(text);
		}
	}
	// 노트를 빼지 못했거나 HTML 이 없으면 노트가 든 채로 내주지 않는다
	const asFile = (zip: Buffer) => ({ size: zip.length, async *slice(start: number, end: number) { yield zip.subarray(start, end); } });
	expect(await zipWithoutNotes(asFile(packed([['index.html', loud], ...media])), async () => null)).toBeNull();
	expect(await zipWithoutNotes(asFile(packed(media)), async () => Buffer.from(''))).toBeNull();
});
