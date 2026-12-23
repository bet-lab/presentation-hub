/** Finder가 남긴 일반 파일과 판정 저장을 실제 내용 폴더와 공개 예제로 확인한다. */
import { cp, link, mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { editLibrary, readLibrary, readLibraryFolder } from '../../src/apps/library.server.ts';
import { requestApi } from '../../src/apps/requests.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';

const finder = ['library', 'library/items', 'library/sets', 'library/statements', 'library/taste', 'library/taste/rule-30']
	.map((folder) => ({ path: folder + '/.DS_Store', bytes: Uint8Array.of(0xff) }));

it('작업 폴더와 커밋에서 정해진 위치의 .DS_Store만 건너뛴다', async () => {
	const tmp = await tempDir('ph-library-finder-');
	try {
		for (const { path, bytes } of finder) {
			const file = join(tmp.dir, path);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, bytes);
		}
		expect(await readLibraryFolder(tmp.dir)).toEqual({ ok: true, value: [] });
		expect(readLibrary(finder)).toEqual(readLibrary([]));
		expect(readLibrary([...finder, finder[1]]).ok).toBe(false);
		for (const path of [
			'library/.ds_store', 'library/items/.DS_Store.tmp', 'library/sets/.other', 'library/other/.DS_Store',
			'library/items/deeper/.DS_Store', 'library/taste/a/deeper/.DS_Store', 'library/taste/../.DS_Store'
		]) expect(readLibrary([{ path, bytes: Buffer.from('{}') }]).ok, path).toBe(false);
	} finally {
		await tmp.cleanup();
	}
});

it('이름이 .DS_Store여도 링크와 디렉터리를 거절한다', async () => {
	const tmp = await tempDir('ph-library-finder-links-');
	try {
		const outside = join(tmp.dir, 'original');
		const file = join(tmp.dir, 'library/items/.DS_Store');
		await writeFile(outside, '{}');
		await mkdir(dirname(file), { recursive: true });
		for (const make of [symlink, link]) {
			await make(outside, file);
			expect((await readLibraryFolder(tmp.dir)).ok).toBe(false);
			await unlink(file);
		}
		await mkdir(file);
		expect((await readLibraryFolder(tmp.dir)).ok).toBe(false);
	} finally {
		await tmp.cleanup();
	}
});

it('요청 폴더의 .DS_Store는 요청으로 읽지 않고, 그 이름의 링크는 거절한다', async () => {
	const tmp = await tempDir('ph-request-finder-');
	const read = () => requestApi(HUB).folder(null, tmp.dir);
	try {
		const folders = ['decks/book/requests', 'library/requests'];
		for (const folder of folders) {
			await mkdir(join(tmp.dir, folder), { recursive: true });
			await writeFile(join(tmp.dir, folder, '.DS_Store'), Uint8Array.of(0xff));
		}
		expect(await read()).toEqual({ requests: [], rows: [] });
		const files = folders.map((folder) => folder + '/14901bed-10d1-45a3-9dfd-1fb2a3827302.json');
		for (const file of files) await writeFile(join(tmp.dir, file), '{}');
		expect((await read()).requests.map(({ path }) => path)).toEqual(files);
		const finder = join(tmp.dir, folders[0], '.DS_Store');
		await unlink(finder);
		await symlink(join(tmp.dir, files[0]), finder);
		await expect(read()).rejects.toThrow('일반 파일을 확인할 수 없습니다.');
	} finally {
		await tmp.cleanup();
	}
});

const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const site = {
	v: 1, rights: { note: '직접 제작' }, id: 'site-sea', kind: 'site', title: '바다',
	collected: { how: '직접 제작', at: '2026-12-20T00:00:00Z' }, tags: [], media: []
};

it('판정을 편집해도 본문과 중첩된 칸의 순서를 그대로 둔다', () => {
	const path = 'library/items/site-sea.json';
	const original = { ...site, marks: { note: '제목', reasons: [], like: true } };
	const text = JSON.stringify(original, null, '  ') + '\n';
	const edited = editLibrary([{ path, bytes: Buffer.from(text) }], path, encode({ marks: { note: '본문' } }));
	if (!edited.ok) throw new Error(JSON.stringify(edited.issues));
	expect(new TextDecoder().decode(edited.value.bytes)).toBe(text.replace('제목', '본문'));
});

it('원문이 한 줄이거나 기본값을 생략해도 같은 판정과 진술은 바이트를 보존한다', () => {
	const statement = { v: 1, id: 'sea', state: 'confirmed', text: '제목을 크게', basis: 'said' };
	for (const [path, value, patch] of [
		['library/items/site-sea.json', site, { favorite: false, marks: { like: null, reasons: [], note: '' } }],
		['library/items/site-sea.json', { ...site, favorite: true }, { favorite: true }],
		['library/statements/sea.json', statement, { text: statement.text }]
	] as const) {
		const bytes = encode(value);
		const result = editLibrary([{ path, bytes }], path, encode(patch));
		if (!result.ok) throw new Error(JSON.stringify(result.issues));
		expect(Buffer.from(result.value.bytes)).toEqual(encode(value));
		expect(editLibrary([{ path, bytes }], path, encode({ ...patch, title: '금지' })).ok).toBe(false);
	}
});

it('판정 후 제목만 바꾼 판이 병합되고 같은 태그로 같은 값을 다시 보내도 새 커밋이 없다', async () => {
	const repo = await contentRepo();
	const { root, git } = repo;
	const home = dirname(root);
	const path = 'library/items/site-cellular-patterns.json';
	const at = join(root, path);
	try {
		await unlink(join(root, 'scenes/sample-card/preview.json'));
		for (const file of finder) await writeFile(join(root, file.path), file.bytes);
		await git('add', '-f', ...finder.map((file) => file.path));
		await git('commit', '-qam', '공개 예제');
		await cp(join(root, 'media/objects'), join(root, '.git/hub/media/objects'), { recursive: true });
		const original = await readFile(at, 'utf8');
		await git('switch', '-qc', 'title');
		await writeFile(at, original.replace(/"title": "[^"]+"/, '"title": "고친 제목"'));
		await git('commit', '-qam', '제목만 변경');
		await git('switch', '-q', 'main');
		const hub = await startHub({ content: root, env: { HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true' } });
		try {
			const url = hub.url + '/api/library/items/site-cellular-patterns';
			expect((await fetch(hub.url + '/api/library/items/.DS_Store')).status).toBe(404);
			const tag = async () => (await fetch(url, { method: 'HEAD' })).headers.get('etag') ?? '';
			const put = (match: string) => fetch(url, {
				method: 'PUT', headers: { origin: hub.url, 'if-match': match, 'content-type': 'application/json' },
				body: JSON.stringify({ marks: { like: true, reasons: [] } })
			});
			const before = await tag();
			const initial = await git('rev-parse', 'HEAD');
			expect((await put(before)).status).toBe(204);
			const current = await tag();
			const changed = await git('rev-parse', 'HEAD');
			expect(changed).not.toBe(initial);
			expect(current).not.toBe(before);
			expect((await put(before)).status).toBe(412);
			expect((await put(current)).status).toBe(204);
			expect(await git('rev-parse', 'HEAD')).toBe(changed);
			expect(await tag()).toBe(current);
			const tree = (await git('merge-tree', '--write-tree', 'HEAD', 'title')).trim();
			expect(JSON.parse(await git('show', tree + ':' + path))).toMatchObject({ title: '고친 제목', marks: { like: true } });
		} finally {
			await hub.close();
		}
	} finally {
		await repo.cleanup();
	}
});
