/** 실제 서비스나 기존 체크아웃 대신 격리한 Git 폴더와 별도 매체 폴더에서만 시험한다. */
import { createHash, randomUUID } from 'node:crypto';
import {
	chmod, link, lstat, mkdir, readdir, readFile, rename, stat, symlink, unlink, utimes, writeFile
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gitBytes, gitText } from '../../src/platform/git.server.ts';
import { openDeviceMediaStore, openFolderMediaStore } from '../../src/slices/media/store-folder.server.ts';
import { createMemoryMediaStore } from '../../src/slices/media/store-memory.server.ts';
import { MediaStoreUnavailable, type MediaObjectJson, type MediaStore } from '../../src/slices/media/store.server.ts';
import { mediaTransferPlan } from '../../src/slices/media/transfer-plan.server.ts';
import { downloadMedia, restoreMedia, uploadMedia, verifyMedia } from '../../src/slices/media/transfer.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';

const svg = Buffer.from('<svg/>');
const object: MediaObjectJson = {
	sha256: createHash('sha256').update(svg).digest('hex'), size: svg.length, type: 'image/svg+xml'
};
const hash = object.sha256;
const prefix = hash.slice(0, 2);
const pathOf = (home: string) => join(home, 'objects', prefix, hash);

async function* bytes() {
	yield svg;
}

let base: string;
let folder: string;
let remote: MediaStore;
let cleanup: () => Promise<void>;

beforeEach(async () => {
	const tmp = await tempDir('ph-transfer-');
	base = tmp.dir;
	cleanup = tmp.cleanup;
	folder = join(base, 'remote');
	await mkdir(folder);
	remote = await openFolderMediaStore(folder);
});

afterEach(async () => cleanup());

async function repository(name: string) {
	const root = join(base, name);
	const common = join(base, name + '-git');
	await mkdir(root);
	await gitBytes(root, ['init', '--initial-branch=main', '--separate-git-dir=' + common, '.']);
	const store = await openDeviceMediaStore(root, readCheckout);
	return { root, common, store, media: join(common, 'hub', 'media') };
}

it('고정한 커밋의 메타로 올리고 새 기기의 별도 Git 공용 폴더에 받는다. 예제와 작업 트리 바이트를 쓰지 않는다', async () => {
	const one = await repository('one');
	const two = await repository('two');
	const path = `media/meta/${prefix}/${hash}.json`;
	await mkdir(dirname(join(one.root, path)), { recursive: true });
	await writeFile(join(one.root, path), JSON.stringify(object, null, '\t') + '\n');
	await gitBytes(one.root, ['add', path]);
	await gitBytes(one.root, ['commit', '-m', 'media']);
	const head = await gitText(one.root, ['rev-parse', 'HEAD']);
	await writeFile(join(one.root, path), '{}');
	const plan = mediaTransferPlan([{ path, mode: '100644', bytes: await gitBytes(one.root, ['show', head + ':' + path]) }]);
	await mkdir(dirname(pathOf(join(one.root, 'media'))), { recursive: true });
	await writeFile(pathOf(join(one.root, 'media')), svg);
	await expect(uploadMedia(plan, { device: one.store, remote })).rejects.toThrow(hash);
	expect(await remote.list()).toEqual([]);
	await one.store.put(object, bytes());
	await uploadMedia(plan, { device: one.store, remote });
	await downloadMedia(plan, { device: two.store, remote });
	expect(await readFile(pathOf(two.media))).toEqual(svg);
	expect(await readFile(pathOf(folder))).toEqual(svg);
	expect(await readdir(two.root)).toEqual(['.git']);
	expect(await gitText(two.root, ['status', '--porcelain'])).toBe('');
	expect(await readdir(join(two.media, 'tmp'))).toEqual([]);
	const before = await stat(pathOf(two.media));
	await downloadMedia(plan, { device: two.store, remote: createMemoryMediaStore() });
	const after = await stat(pathOf(two.media));
	expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
});

it('공용 폴더가 다르거나 기기의 hub가 링크이면 쓰지 않는다. 등록 파일을 바꾸면 이미 연 저장소도 거절한다', async () => {
	const { root, common, store } = await repository('device');
	await expect(openDeviceMediaStore(root, async () => ({ commonDir: folder, branch: 'main' }))).rejects.toThrow();
	await expect(openDeviceMediaStore(root, async () => null)).rejects.toThrow();
	await symlink(folder, join(common, 'hub'));
	await expect(store.put(object, bytes())).rejects.toThrow();
	expect(await readdir(folder)).toEqual([]);
	await unlink(join(common, 'hub'));
	await rename(join(root, '.git'), join(root, '.git-before'));
	await writeFile(join(root, '.git'), 'gitdir: ' + common + '\n');
	await expect(store.put(object, bytes())).rejects.toThrow();
	await expect(lstat(join(common, 'hub'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('복원은 개별 파일의 누락·크기 오류만 해시로 돌려주고 저장소 읽기와 체크아웃 오류는 전파한다', async () => {
	const { root, common, store, media } = await repository('device');
	const missing = [{ object, bytes: null }];
	expect(await restoreMedia(missing, store)).toEqual({ sha256: hash });
	const error = new Error('Git 읽기 실패');
	const failed = new ReadableStream<Uint8Array>({ pull(controller) { controller.error(error); } });
	await expect(restoreMedia([{ object, bytes: failed }], store)).rejects.toBe(error);
	expect(await store.has(hash)).toBe(false);
	await store.put(object, bytes());
	expect(await restoreMedia(missing, store)).toBeUndefined();
	await writeFile(pathOf(media), 'short');
	expect(await restoreMedia(missing, store)).toEqual({ sha256: hash });
	expect(await readFile(pathOf(media), 'utf8')).toBe('short');
	await rename(join(root, '.git'), join(root, '.git-before'));
	await writeFile(join(root, '.git'), 'gitdir: ' + common + '\n');
	await expect(restoreMedia(missing, store)).rejects.toThrow();
});

it('기본 Git 공용 폴더의 hub/media에만 쓴다. 원격 설정으로 Git 폴더를 잘못 지정해도 보존한다', async () => {
	const root = join(base, 'content');
	await mkdir(root);
	await gitBytes(root, ['init', '--initial-branch=main', '.']);
	const git = join(root, '.git');
	const entries = await readdir(join(git, 'objects'));
	const store = await openDeviceMediaStore(root, readCheckout);
	expect(await store.list()).toEqual([]);
	await expect(lstat(join(git, 'hub'))).rejects.toMatchObject({ code: 'ENOENT' });
	await store.put(object, bytes());
	expect(await readFile(pathOf(join(git, 'hub', 'media')))).toEqual(svg);
	const { common } = await repository('separate');
	for (const path of [root, git, join(git, 'hub', 'media'), common]) {
		await expect(openFolderMediaStore(path)).rejects.toBeInstanceOf(MediaStoreUnavailable);
	}
	expect(await readdir(join(git, 'objects'))).toEqual(entries);
	expect(await readdir(root)).toEqual(['.git']);
});

it('없는 원격 경로와 잘못된 뿌리, 사라졌다가 같은 경로에 다시 생긴 폴더는 자동 생성하거나 쓰지 않는다', async () => {
	const missing = join(base, 'missing');
	const alias = join(base, 'alias');
	await symlink(folder, alias);
	await writeFile(join(base, 'file'), 'preserve');
	for (const path of [missing, alias, 'relative', '/', join(base, 'file')]) {
		await expect(openFolderMediaStore(path)).rejects.toBeInstanceOf(MediaStoreUnavailable);
	}
	await expect(lstat(missing)).rejects.toMatchObject({ code: 'ENOENT' });
	await rename(folder, join(base, 'before'));
	await expect(remote.list()).rejects.toBeInstanceOf(MediaStoreUnavailable);
	await mkdir(folder);
	await expect(remote.put(object, bytes())).rejects.toBeInstanceOf(MediaStoreUnavailable);
	expect(await readdir(folder)).toEqual([]);
	expect(await readFile(join(base, 'file'), 'utf8')).toBe('preserve');
});

it.each(['tmp', 'objects', 'objects/' + prefix])('하위 링크 %s를 따라가 쓰지 않는다', async (part) => {
	const outside = join(base, 'outside');
	await mkdir(outside);
	const path = join(folder, part);
	await mkdir(dirname(path), { recursive: true });
	await symlink(outside, path);
	await expect(remote.put(object, bytes())).rejects.toThrow();
	expect((await lstat(path)).isSymbolicLink()).toBe(true);
	expect(await readdir(outside)).toEqual([]);
});

it.each(['symlink', 'link', 'directory'])('해시 자리가 %s이면 조회·목록·읽기·넣기를 모두 거절하고 보존한다', async (kind) => {
	const outside = join(base, 'outside');
	const path = pathOf(folder);
	await writeFile(outside, svg);
	await mkdir(dirname(path), { recursive: true });
	if (kind === 'link') await link(outside, path);
	else if (kind === 'symlink') await symlink(outside, path);
	else await mkdir(path);
	const before = await lstat(path);
	await expect(remote.has(hash)).rejects.toThrow();
	await expect(remote.list()).rejects.toThrow();
	await expect(verifyMedia([object], remote)).rejects.toThrow();
	await expect(remote.put(object, bytes())).rejects.toThrow();
	expect((await lstat(path)).ino).toBe(before.ino);
	expect(await readFile(outside)).toEqual(svg);
});

/** 이름을 건 뒤 임시 이름을 떼기 전에 강제 종료된 모양이다. */
async function interrupted(home: string, name: string, content: Uint8Array = svg) {
	const temporary = join(home, 'tmp', name);
	await mkdir(dirname(temporary), { recursive: true });
	await mkdir(dirname(pathOf(home)), { recursive: true });
	await writeFile(temporary, content);
	await link(temporary, pathOf(home));
	return temporary;
}

it.each([
	['device', '11111111-2222-4333-8444-555555555555'],
	['shared', '11111111-2222-4333-8444-555555555555'],
	['device', '4321-0123456789abcdef']
])('이름을 건 직후 끊긴 게시는 다음 조회가 임시 이름만 떼고 이어간다 (%s, %s)', async (kind, name) => {
	const { store, media } = await repository('device');
	const home = kind === 'device' ? media : folder;
	const target = kind === 'device' ? store : remote;
	for (const use of [
		() => target.has(hash), () => target.list(), () => verifyMedia([object], target), () => target.put(object, bytes())
	]) {
		await interrupted(home, name);
		await use();
		expect(await readdir(join(home, 'tmp'))).toEqual([]);
		expect((await lstat(pathOf(home))).nlink).toBe(1);
		expect(await readFile(pathOf(home))).toEqual(svg);
		await unlink(pathOf(home));
	}
});

it.each([
	['바이트가 해시와 다르다', '11111111-2222-4333-8444-555555555555', Buffer.from('<sgv/>')], ['허브가 붙인 이름이 아니다', 'mine.svg', svg]
])('두 이름이 남았어도 %s면 어느 쪽도 지우지 않고 거절한다', async (_, name, content) => {
	const temporary = await interrupted(folder, name, content);
	await expect(remote.has(hash)).rejects.toThrow();
	await expect(remote.put(object, bytes())).rejects.toThrow();
	expect(await readFile(temporary)).toEqual(content);
	expect(await readFile(pathOf(folder))).toEqual(content);
});

it('게시하지 못한 임시 파일은 저장소의 시각으로 하루가 지난 것만 치운다. 다른 기기가 쓰는 중인 것과 모르는 파일은 남긴다', async () => {
	const tmp = join(folder, 'tmp');
	await mkdir(tmp);
	const [stale, writing, linked] = [randomUUID(), randomUUID(), randomUUID()];
	const hours = (count: number) => new Date(Date.now() - count * 3_600_000);
	for (const [name, age] of [[stale, 25], [writing, 23], [linked, 25], ['notes.txt', 25]] as const) {
		await writeFile(join(tmp, name), name);
		if (name === linked) await link(join(tmp, name), join(base, 'outside'));
		await utimes(join(tmp, name), hours(age), hours(age));
	}
	// 이 기기의 시계가 사흘 앞서도 다른 기기가 방금 쓴 파일을 오래된 것으로 보지 않는다.
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * 86_400_000 });
	try {
		await remote.put(object, bytes());
	} finally {
		vi.useRealTimers();
	}
	expect((await readdir(tmp)).sort()).toEqual([writing, linked, 'notes.txt'].sort());
	expect(await readFile(pathOf(folder))).toEqual(svg);
});

it('읽기 전용 폴더의 조회는 쓰지 않는다. 쓰기 실패와 읽기 권한 거절을 누락으로 처리하지 않는다', async () => {
	await chmod(folder, 0o555);
	try {
		expect(await remote.list()).toEqual([]);
		expect(await remote.has(hash)).toBe(false);
		if (process.getuid?.() !== 0) await expect(remote.put(object, bytes())).rejects.toBeInstanceOf(MediaStoreUnavailable);
		expect(await readdir(folder)).toEqual([]);
	} finally {
		await chmod(folder, 0o755);
	}
	await remote.put(object, bytes());
	await chmod(pathOf(folder), 0);
	try {
		if (process.getuid?.() !== 0) await expect(verifyMedia([object], remote)).rejects.toBeInstanceOf(MediaStoreUnavailable);
	} finally {
		await chmod(pathOf(folder), 0o600);
	}
	expect(await readFile(pathOf(folder))).toEqual(svg);
});

it('이미 있는 손상 파일을 덮지 않는다. 쓰기 도중 다른 쪽이 놓은 파일도 검증한다', async () => {
	const path = pathOf(folder);
	const other = Buffer.from('<sgv/>');
	async function* race() {
		yield svg;
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, other);
	}
	await expect(remote.put(object, race())).rejects.toThrow(hash);
	await expect(remote.put(object, bytes())).rejects.toThrow(hash);
	const device = createMemoryMediaStore();
	await device.put(object, bytes());
	await expect(uploadMedia([object], { device, remote })).rejects.toThrow(hash);
	expect(await readFile(path)).toEqual(other);
	expect(await readdir(join(folder, 'tmp'))).toEqual([]);
});

it('도중에 끊기거나 손상된 원격 바이트는 임시 파일만 치운다. 같은 커밋으로 다시 받는다', async () => {
	const { store: device, media } = await repository('device');
	async function* interrupted() {
		yield svg.subarray(0, 3);
		throw new MediaStoreUnavailable();
	}
	await expect(downloadMedia([object], { device, remote: { ...remote, get: interrupted } })).rejects.toBeInstanceOf(MediaStoreUnavailable);
	expect(await device.list()).toEqual([]);
	expect(await readdir(join(media, 'tmp'))).toEqual([]);
	await remote.put(object, bytes());
	await writeFile(pathOf(folder), '<sgv/>');
	await expect(downloadMedia([object], { device, remote })).rejects.toThrow(hash);
	expect(await device.list()).toEqual([]);
	expect(await readdir(join(media, 'tmp'))).toEqual([]);
	expect(await readFile(pathOf(folder), 'utf8')).toBe('<sgv/>');
	await writeFile(pathOf(folder), svg);
	await downloadMedia([object], { device, remote });
	expect(await readFile(pathOf(media))).toEqual(svg);
});

it('오래된 임시 파일은 허브가 지을 수 있는 이름일 때만 치운다', async () => {
	const tmp = join(folder, 'tmp');
	const mine = [
		'00000000-0000-0000-0000-000000000000', 'deadbeef-feed-1111-cccc-000000000001', '0-1111111111111111', 'original.any'
	];
	const abandoned = ['11111111-2222-4333-8444-555555555555', '4321-0123456789abcdef'];
	await mkdir(tmp);
	for (const name of [...mine, ...abandoned]) {
		await writeFile(join(tmp, name), name);
		await utimes(join(tmp, name), 1, 1);
	}
	await remote.put(object, bytes());
	expect((await readdir(tmp)).sort()).toEqual([...mine].sort());
	for (const name of mine) expect(await readFile(join(tmp, name), 'utf8')).toBe(name);
});

it('임시 파일 내용을 바꾸면 공개하지 않는다. 다른 파일로 바꿔 놓으면 그 파일을 지우지도 않는다', async () => {
	const tmp = join(folder, 'tmp');
	async function* alter(replace: boolean) {
		yield svg;
		const path = join(tmp, (await readdir(tmp))[0]);
		if (replace) await rename(path, join(base, 'original'));
		await writeFile(path, '<sgv/>');
	}
	await expect(remote.put(object, alter(false))).rejects.toThrow(hash);
	expect(await readdir(tmp)).toEqual([]);
	await expect(remote.put(object, alter(true))).rejects.toThrow();
	expect(await readFile(join(tmp, (await readdir(tmp))[0]), 'utf8')).toBe('<sgv/>');
	expect(await remote.has(hash)).toBe(false);
});

it('다 읽은 뒤에도 같은 바이트의 다른 파일로 바뀐 것을 거절한다', async () => {
	await remote.put(object, bytes());
	const stream = remote.get(object)[Symbol.asyncIterator]();
	expect((await stream.next()).value).toEqual(svg);
	await rename(pathOf(folder), join(base, 'old'));
	await writeFile(pathOf(folder), svg);
	await expect(stream.next()).rejects.toThrow(hash);
});

it('묶음을 올리는 중 앞 파일이 바뀌면 최종 검증이 실패한다. 전송 목록이 바뀌어도 처음 목록만 보낸다', async () => {
	const device = createMemoryMediaStore();
	const other = Buffer.from('<svg>2</svg>');
	const second = { ...object, sha256: createHash('sha256').update(other).digest('hex'), size: other.length };
	await device.put(object, bytes());
	await device.put(second, (async function* () { yield other; })());
	const plan = [{ ...object }, second];
	const changing: MediaStore = {
		...remote,
		async put(item, data) {
			await remote.put(item, data);
			if (item.sha256 === hash) {
				plan.splice(1);
				plan[0].size++;
			} else await writeFile(pathOf(folder), '<sgv/>');
		}
	};
	await expect(uploadMedia(plan, { device, remote: changing })).rejects.toThrow(hash);
	expect(await remote.list()).toEqual([hash, second.sha256].sort());
});

it('대용량 파일은 나눠 받고 크기가 초과되면 남은 입력을 읽지 않는다', async () => {
	const block = Buffer.alloc(1024 * 1024, 0x20);
	const digest = createHash('sha256').update(svg);
	for (let n = 0; n < 12; n++) digest.update(block);
	const large = { ...object, sha256: digest.digest('hex'), size: svg.length + 12 * block.length };
	async function* content() {
		yield svg;
		for (let n = 0; n < 12; n++) yield block;
	}
	await remote.put(large, content());
	let total = 0;
	for await (const chunk of remote.get(large)) {
		expect(chunk.length).toBeLessThanOrEqual(256 * 1024);
		total += chunk.length;
	}
	expect(total).toBe(large.size);
	let past = false;
	async function* excessive() {
		yield block;
		past = true;
	}
	await expect(remote.put(object, excessive())).rejects.toThrow(hash);
	expect(past).toBe(false);
	expect(await readdir(join(folder, 'tmp'))).toEqual([]);
});
