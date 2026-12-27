/** 임시 Git의 원문을 읽는다. 같은 객체를 여러 경로에 두어도 출력에는 경로 수만큼 본문과 구분자가 붙는다. */
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import * as git from '../../src/platform/git.server.ts';
import { bindCheckout } from '../../src/slices/content-landing/checkout.server.ts';
import {
	readCatalogFiles, readLibraryFiles, readMediaFiles, readTransferFiles
} from '../../src/slices/content-landing/committed-files.server.ts';
import { tempDir } from '../helpers/build.ts';

afterEach(() => { vi.restoreAllMocks(); });

async function fixture(format = 'sha1') {
	const { dir, cleanup } = await tempDir('hub-committed-');
	onTestFinished(cleanup);
	const run = (...args: string[]) => git.gitText(dir, args);
	await run('init', '--template=', '--initial-branch=main', '--object-format=' + format);
	await run('commit', '--allow-empty', '-m', 'base');
	const base = await run('rev-parse', 'HEAD');
	const site = await bindCheckout({ root: dir, commonDir: join(dir, '.git'), branch: 'main' });
	return {
		site, base, run,
		store: (input: Uint8Array) => git.gitText(dir, ['hash-object', '-w', '--stdin'], { input }),
		async commit(files: { path: string; oid: string; mode?: string }[]) {
			const input = files.map(({ path, oid, mode }) => (mode ?? '100644') + ' ' + oid + '\t' + path + '\0').join('');
			await git.gitBytes(dir, ['update-index', '-z', '--index-info'], { input });
			await run('commit', '-m', 'files');
			return run('rev-parse', 'HEAD');
		}
	};
}

it('본문 합계만 64 MiB인 작은 파일들을 나눠 읽는 동안 HEAD가 옮겨도 원래 순서와 모드를 유지한다', async () => {
	const { site, base, store, commit, run } = await fixture('sha256');
	const blocks = [Buffer.alloc(256 * 1024, 0xff), Buffer.alloc(256 * 1024, 10)];
	const ids = [await store(blocks[0]), await store(blocks[1])];
	const entries = Array.from({ length: 256 }, (_, i) => ({
		path: 'library/items/' + String(i).padStart(3, '0'), oid: ids[i % 2], mode: i % 3 ? '100644' : '100755'
	}));
	const head = await commit([...entries].reverse());
	const read = git.gitBytes;
	let calls = 0;
	vi.spyOn(git, 'gitBytes').mockImplementation(async (root, args, options) => {
		const result = await read(root, args, options);
		if (args[0] === 'cat-file' && args[1] !== '-t' && ++calls === 1) {
			await run('update-ref', 'refs/heads/main', base, head);
		}
		return result;
	});
	const files = await readLibraryFiles(site, head);
	expect(calls).toBeGreaterThan(1);
	expect(calls).toBeLessThan(entries.length);
	expect(await run('rev-parse', 'HEAD')).toBe(base);
	expect(files).toHaveLength(entries.length);
	for (const [i, { path, mode, bytes }] of files.entries()) {
		expect([path, mode]).toEqual([entries[i].path, entries[i].mode]);
		expect(blocks[i % 2].equals(bytes)).toBe(true);
	}
});

it('여러 테마의 메타만 묶어 읽고 자산도 원래 경로 순서와 모드를 유지한다', async () => {
	const { site, store, commit } = await fixture();
	const asset = await store(Buffer.from('asset'));
	const meta = Buffer.from('{"v":1}');
	const json = await store(meta);
	const head = await commit([
		{ path: 'themes/a/theme.css', oid: asset },
		{ path: 'themes/a/theme.json', oid: json },
		{ path: 'themes/b/font.woff2', oid: asset, mode: '100755' },
		{ path: 'themes/b/theme.json', oid: json }
	]);
	const read = vi.spyOn(git, 'gitBytes');
	const result = await readTransferFiles(site, head);
	const batches = read.mock.calls.filter(([, args]) => args[0] === 'cat-file' && args[1] !== '-t');
	expect(batches.map(([, , options]) => String(options?.input))).toEqual([json + '\n' + json + '\n']);
	expect(result.themes.map(({ path, mode, bytes }) => [path, mode, Buffer.from(bytes)])).toEqual([
		['themes/a/theme.css', '100644', Buffer.alloc(0)],
		['themes/a/theme.json', '100644', meta],
		['themes/b/font.woff2', '100755', Buffer.alloc(0)],
		['themes/b/theme.json', '100644', meta]
	]);
});

it('요청 폴더에 커밋된 .DS_Store와 .gitkeep은 요청으로 읽지 않고, 다른 숨김 파일과 아래 폴더의 것은 그대로 돌려준다', async () => {
	const { site, store, commit } = await fixture();
	const oid = await store(Buffer.from('{}'));
	const extras = ['decks/a/requests', 'library/requests'].flatMap((folder) => [folder + '/.DS_Store', folder + '/.gitkeep']);
	const files = [
		'decks/a/requests/.other', 'decks/a/requests/deep/.DS_Store', 'decks/a/requests/deep/.gitkeep', 'library/requests/x.json'
	];
	const head = await commit([...extras, ...files].map((path) => ({ path, oid })));
	for (const scope of ['all', 'requests'] as const) {
		expect((await readTransferFiles(site, head, scope)).requests.map(({ path }) => path)).toEqual(files);
	}
});

it('커밋의 library/inbox 폴더는 목록·전송·요청 어느 쪽에서도 읽지 않고, 그 이름의 파일은 그대로 돌려준다', async () => {
	const { site, store, commit, run } = await fixture();
	const oid = await store(Buffer.from('{}'));
	const inbox = await store(Buffer.from('흡수하기 전의 자료'));
	const files = ['library/inboxes/a.json', 'library/items/inbox/a.json', 'library/items/site-a.json'];
	/** 어느 읽기로도 같은 목록이 나와야 한다. */
	async function expectPaths(head: string, expected: string[]) {
		const results = [await readLibraryFiles(site, head), (await readCatalogFiles(site, head)).library];
		for (const scope of ['all', 'library', 'requests'] as const) results.push((await readTransferFiles(site, head, scope)).library);
		for (const result of results) expect(result.map(({ path }) => path)).toEqual(expected);
	}
	const head = await commit([
		{ path: 'library/inbox/README.md', oid: inbox }, { path: 'library/inbox/decks/deck-a.json', oid: inbox },
		...files.map((path) => ({ path, oid }))
	]);
	const read = vi.spyOn(git, 'gitBytes');
	await expectPaths(head, files);
	expect(read.mock.calls.filter(([, args, options]) => args[0] === 'cat-file' && (args.join(' ') + options?.input).includes(inbox))).toEqual([]);
	await run('rm', '-r', '-q', '--cached', 'library/inbox');
	await expectPaths(await commit([{ path: 'library/inbox', oid }]), ['library/inbox', ...files]);
});

it('보관한 최종본의 파일은 매체 전송과 목록이 읽지 않는다', async () => {
	const { site, store, commit } = await fixture();
	const oid = await store(Buffer.from('{}'));
	const html = await store(Buffer.from('구운 덱'));
	const folder = 'finals/2026-12-28-1a2b3c4d/';
	const head = await commit([
		{ path: 'decks/a/deck.json', oid }, { path: folder + 'deck.html', oid: html }, { path: folder + 'deck.json', oid: html }, { path: folder + 'final.json', oid: html }
	]);
	const read = vi.spyOn(git, 'gitBytes');
	const results = [await readCatalogFiles(site, head, true)];
	for (const scope of ['all', 'library', 'requests'] as const) {
		const { carried, ...files } = await readTransferFiles(site, head, scope);
		expect(carried.size).toBe(0);
		results.push(files);
	}
	expect(results.flatMap((result) => Object.values(result).flat()).filter((file) => !(typeof file === 'string' ? file : file.path).startsWith('decks/'))).toEqual([]);
	expect(read.mock.calls.filter(([, args, options]) => args[0] === 'cat-file' && (args.join(' ') + options?.input).includes(html))).toEqual([]);
});

it('해시를 얻지 못하는 관계 파일이 있어도 물은 원본의 메타와 관계만 읽는다', async () => {
	const { site, store, commit } = await fixture();
	const oid = await store(Buffer.from('{}'));
	const [asked, derived, other] = ['a', 'b', 'c'].map((digit) => digit.repeat(64));
	const meta = (hash: string) => 'media/meta/' + hash.slice(0, 2) + '/' + hash + '.json';
	const relations = ['media/derived/' + asked + '/notes.txt', 'media/derived/' + asked + '/webp.v1.' + derived + '.json'];
	const head = await commit([
		'decks/a/deck.json', 'library/items/a.json', 'media/meta/readme', meta(other), meta(asked), meta(derived), ...relations
	].map((path) => ({ path, oid })));
	const files = await readMediaFiles(site, head, [asked]);
	expect(files.map(({ path }) => path)).toEqual([...relations, meta(asked), meta(derived)]);
});

it('전송할 단일 객체는 64 MiB까지 읽고 한 바이트라도 넘으면 거절한다', async () => {
	const { site, store, commit } = await fixture();
	const size = 64 * 1024 * 1024;
	const data = Buffer.alloc(size + 1);
	data[size - 1] = 0xff;
	const path = 'library/items/full.json';
	const empty = await store(Buffer.alloc(0));
	const head = await commit([
		{ path: 'decks/a/deck.json', oid: empty },
		{ path, oid: await store(data.subarray(0, size)) },
		{ path: 'media/meta/z.json', oid: empty }
	]);
	const result = await readTransferFiles(site, head);
	expect(result.decks[0].bytes.byteLength).toBe(0);
	expect(result.media[0].bytes.byteLength).toBe(0);
	expect(result.library[0].path).toBe(path);
	expect(data.subarray(0, size).equals(result.library[0].bytes)).toBe(true);
	const invalid = await commit([{ path, oid: await store(data) }]);
	await expect(readLibraryFiles(site, invalid)).rejects.toThrow('지원하지 않는 파일');
});

it('객체 이름·종류·길이·내용·구분자·마지막 경계가 다르면 일부 결과도 돌려주지 않는다', async () => {
	const { site, store, commit } = await fixture();
	const oid = await store(Buffer.from('abc'));
	const head = await commit([{ path: 'library/a', oid }, { path: 'library/b', oid }]);
	const first = oid + ' blob 3\nabc\n';
	const read = git.gitBytes;
	let second = '';
	vi.spyOn(git, 'gitBytes').mockImplementation((root, args, options) =>
		args[1] === '--batch' ? Promise.resolve(Buffer.from(first + second)) : read(root, args, options));
	for (second of [
		'0'.repeat(oid.length) + ' blob 3\nabc\n', oid + ' tree 3\nabc\n', oid + ' blob 4\nabc\n',
		oid + ' blob 3 extra\nabc\n', oid + ' blob 3\nabd\n', first.slice(0, -1), first + '\n', ''
	]) {
		await expect(readLibraryFiles(site, head)).rejects.toThrow();
	}
});

/** 읽는 동안 띄운 Git의 하위 명령과 본문을 물은 객체다. */
async function gitDuring<T>(read: () => Promise<T>) {
	const text = vi.spyOn(git, 'gitText');
	const bytes = vi.spyOn(git, 'gitBytes');
	const result = await read();
	const calls = [...text.mock.calls, ...bytes.mock.calls].map(([, args]) => args.slice(0, 2).join(' '));
	const asked = bytes.mock.calls.flatMap(([, args, options]) =>
		args[1] === '--batch' ? String(options?.input).trim().split('\n') : args[1] === 'blob' ? [args[2]] : []);
	vi.restoreAllMocks();
	return { result, calls, asked };
}

it('이미 읽은 커밋은 Git에 다시 묻지 않고 다음 커밋에서는 바뀐 파일만 읽는다. 받은 바이트를 고쳐도 다음 조회는 원문을 준다', async () => {
	const { site, store, commit } = await fixture();
	const [kept, before, after] = await Promise.all(['그대로인 항목', '고치기 전', '고친 뒤'].map((text) => store(Buffer.from(text))));
	const first = await commit([{ path: 'library/items/a.json', oid: kept }, { path: 'library/items/b.json', oid: before }]);
	const texts = (files: { bytes: Uint8Array }[]) => files.map(({ bytes }) => Buffer.from(bytes).toString());
	const once = await gitDuring(() => readLibraryFiles(site, first));
	expect(once.asked).toEqual([kept, before]);
	once.result[0].bytes.fill(0);
	const again = await gitDuring(() => readLibraryFiles(site, first));
	expect(again.calls).toEqual([]);
	expect(texts(again.result)).toEqual(['그대로인 항목', '고치기 전']);
	again.result[0].bytes.fill(0);
	expect(texts(await readLibraryFiles(site, first))).toEqual(['그대로인 항목', '고치기 전']);

	const second = await commit([{ path: 'library/items/b.json', oid: after }]);
	const next = await gitDuring(() => readLibraryFiles(site, second));
	expect(next.asked).toEqual([after]);
	expect(texts(next.result)).toEqual(['그대로인 항목', '고친 뒤']);
	expect(texts(await readLibraryFiles(site, first))).toEqual(['그대로인 항목', '고치기 전']);
});

it('기억하는 커밋은 셋, 원문은 32 MiB까지이고 오래 쓰지 않은 것부터 다시 읽는다', async () => {
	const { site, store, commit } = await fixture();
	const heads: string[] = [];
	const blobs: string[] = [];
	for (let i = 0; i < 5; i++) {
		blobs.push(await store(Buffer.alloc(7 * 1024 * 1024, 'memory ' + i)));
		heads.push(await commit([{ path: 'library/items/a.json', oid: blobs[i] }]));
		await readLibraryFiles(site, heads[i]);
	}
	const last = await gitDuring(() => readLibraryFiles(site, heads[4]));
	expect(last.calls).toEqual([]);
	expect((await gitDuring(() => readLibraryFiles(site, heads[2]))).calls).toEqual([]);
	// 넷째로 오래된 커밋은 트리만, 가장 오래된 커밋은 원문까지 다시 읽는다.
	const older = await gitDuring(() => readLibraryFiles(site, heads[1]));
	expect(older.calls).toContain('ls-tree --full-tree');
	expect(older.asked).toEqual([]);
	expect((await gitDuring(() => readLibraryFiles(site, heads[0]))).asked).toEqual([blobs[0]]);

	const large = await commit([{ path: 'library/items/a.json', oid: await store(Buffer.alloc(9 * 1024 * 1024, 'large')) }]);
	await readLibraryFiles(site, large);
	expect((await gitDuring(() => readLibraryFiles(site, large))).asked).toHaveLength(1);
});
