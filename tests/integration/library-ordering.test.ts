/** 내용이 아닌 파일과 폴더, 판정 저장을 실제 내용 폴더와 공개 예제로 확인한다. */
import { cp, link, mkdir, readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { editLibrary, readLibrary, readLibraryFolder } from '../../src/apps/library.server.ts';
import { requestApi } from '../../src/apps/requests.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';

/** Finder가 폴더를 열 때 남기는 파일과 빈 폴더를 커밋하려고 두는 파일. */
const names = ['.DS_Store', '.gitkeep'];
const extras = ['library', 'library/items', 'library/sets', 'library/statements', 'library/taste', 'library/taste/rule-30']
	.flatMap((folder) => names.map((name) => ({ path: folder + '/' + name, bytes: Uint8Array.of(0xff) })));

it('작업 폴더와 커밋에서 정해진 위치의 .DS_Store와 .gitkeep만 건너뛴다', async () => {
	const tmp = await tempDir('ph-library-extras-');
	try {
		for (const { path, bytes } of extras) {
			const file = join(tmp.dir, path);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, bytes);
		}
		expect(await readLibraryFolder(tmp.dir)).toEqual({ ok: true, value: [] });
		expect(readLibrary(extras)).toEqual(readLibrary([]));
		expect(readLibrary([...extras, extras[1]]).ok).toBe(false);
		for (const path of ['library/sets/.other', ...names.flatMap((name) => [
			'library/' + name.toUpperCase(), 'library/items/' + name + '.tmp', 'library/other/' + name,
			'library/items/deeper/' + name, 'library/taste/a/deeper/' + name, 'library/taste/../' + name
		])]) expect(readLibrary([{ path, bytes: Buffer.from('{}') }]).ok, path).toBe(false);
	} finally {
		await tmp.cleanup();
	}
});

it.each(names)('이름이 %s여도 링크와 디렉터리를 거절한다', async (name) => {
	const tmp = await tempDir('ph-library-extra-links-');
	try {
		const outside = join(tmp.dir, 'original');
		const file = join(tmp.dir, 'library/items', name);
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

it('흡수하기 전의 자료를 둔 library/inbox 폴더는 읽지 않고, 그 이름의 파일과 링크는 거절한다', async () => {
	const tmp = await tempDir('ph-library-inbox-');
	const read = async () => {
		const files = await readLibraryFolder(tmp.dir);
		return files.ok && readLibrary(files.value).ok;
	};
	try {
		const inbox = join(tmp.dir, 'library/inbox');
		await mkdir(join(inbox, 'decks/원본 그림'), { recursive: true });
		for (const file of ['README.md', '.other', 'decks/deck-a.json', 'decks/원본 그림/1.png']) await writeFile(join(inbox, file), '{');
		expect(await readLibraryFolder(tmp.dir)).toEqual({ ok: true, value: [] });
		const aside = join(tmp.dir, 'aside');
		await rename(inbox, aside);
		await symlink(aside, inbox);
		expect(await read()).toBe(false);
		await unlink(inbox);
		await writeFile(inbox, '{}');
		expect(await read()).toBe(false);
		await unlink(inbox);
		expect(await read()).toBe(true);
		for (const path of ['library/inboxes', 'library/items/inbox']) {
			await mkdir(join(tmp.dir, path), { recursive: true });
			expect(await read(), path).toBe(false);
			await rename(join(tmp.dir, path), join(aside, path.replaceAll('/', '-')));
		}
	} finally {
		await tmp.cleanup();
	}
});

it.each(names)('요청 폴더의 %s는 요청으로 읽지 않고, 그 이름의 링크는 거절한다', async (name) => {
	const tmp = await tempDir('ph-request-extra-');
	const read = () => requestApi(HUB).folder(null, tmp.dir);
	try {
		const folders = ['decks/book/requests', 'library/requests'];
		for (const folder of folders) {
			await mkdir(join(tmp.dir, folder), { recursive: true });
			await writeFile(join(tmp.dir, folder, name), Uint8Array.of(0xff));
		}
		expect(await read()).toEqual({ requests: [], rows: [] });
		const files = folders.map((folder) => folder + '/14901bed-10d1-45a3-9dfd-1fb2a3827302.json');
		for (const file of files) await writeFile(join(tmp.dir, file), '{}');
		expect((await read()).requests.map(({ path }) => path)).toEqual(files);
		const extra = join(tmp.dir, folders[0], name);
		await unlink(extra);
		await symlink(join(tmp.dir, files[0]), extra);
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
		const others = [...extras, { path: 'library/inbox/decks/deck-a.json', bytes: Buffer.from('{') }];
		for (const { path, bytes } of others) {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await writeFile(join(root, path), bytes);
		}
		await git('add', '-f', ...others.map(({ path }) => path));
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
