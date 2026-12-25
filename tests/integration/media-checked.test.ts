/** 끝까지 읽어 확인한 매체는 파일이 그대로인 동안 다시 읽지 않는다. 바뀌거나 없어진 것은 다음 회차가 알아챈다. */
import { createHash } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, rename, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { downloadMedia, MediaNotUploaded, openSyncStores, uploadMedia, type MediaObjectJson, type SyncChecked } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const HOUR = 60 * 60 * 1000;
const contents = ['가', '나', '다', '라'].map((name) => Buffer.from('<svg><!--' + name + '--></svg>'));
const plan: MediaObjectJson[] = contents.map((bytes) => ({
	sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, type: 'image/svg+xml'
}));
const [first] = plan;
let at: Record<'device' | 'remote', (object: MediaObjectJson) => string>;
let checked: SyncChecked;
let openStores: () => ReturnType<typeof openSyncStores>;
let round: () => Promise<number>;
let later: (ms: number) => void;

beforeEach(async () => {
	const { dir, cleanup } = await tempDir('ph-media-checked-');
	onTestFinished(async () => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		await cleanup();
	});
	const contentRoot = join(dir, 'content');
	const mediaFolder = join(dir, 'store');
	for (const folder of ['hub', 'content', 'store']) await mkdir(join(dir, folder));
	await gitIn(contentRoot)('init', '-q', '-b', 'main');
	const place = (media: string) => ({ sha256 }: MediaObjectJson) => join(media, 'objects', sha256.slice(0, 2), sha256);
	at = { device: place(join(contentRoot, '.git/hub/media')), remote: place(mediaFolder) };
	for (const [i, object] of plan.entries()) {
		await mkdir(dirname(at.remote(object)), { recursive: true });
		await writeFile(at.remote(object), contents[i]);
	}
	const probe = await open(at.remote(first));
	const read = vi.spyOn(Object.getPrototypeOf(probe) as typeof probe, 'read');
	await probe.close();
	checked = { device: new Map(), remote: new Map(), landed: new Map() };
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
	later = (ms) => { vi.setSystemTime(Date.now() + ms); };
	openStores = () => openSyncStores({ contentRoot, hubRoot: join(dir, 'hub'), place: { folder: mediaFolder } }, readCheckout, checked);
	/** 서버의 회차처럼 저장소를 새로 열어 받고 올린다. 매체를 읽은 횟수를 돌려준다. */
	round = async () => {
		read.mockClear();
		const stores = await openStores();
		await downloadMedia(plan, stores);
		await uploadMedia(plan, stores);
		return read.mock.calls.length;
	};
});

/** 받은 바로 뒤의 파일은 기억하지 않는다. 시간이 지난 뒤 한 번 더 읽어야 기억한다. */
async function settle() {
	expect(await round()).toBeGreaterThan(0);
	later(HOUR);
	expect(await round()).toBeGreaterThan(0);
	expect(await round()).toBe(0);
}

it('방금 놓은 파일은 다시 읽고, 그 뒤로는 그대로인 매체를 읽지 않으며, 하루가 지나거나 시계가 뒤로 가면 모두 다시 읽는다', async () => {
	expect(await round()).toBeGreaterThan(0);
	expect(checked.device.size).toBe(0);
	expect(await round()).toBeGreaterThan(0);
	later(HOUR);
	const all = await round();
	expect(all).toBeGreaterThanOrEqual(plan.length * 2);
	expect(await round()).toBe(0);
	later(23 * HOUR);
	expect(await round()).toBe(0);
	later(HOUR);
	expect(await round()).toBe(all);
	expect(await round()).toBe(0);
	later(-2 * HOUR);
	expect(await round()).toBe(all);
});

it.each(['device', 'remote'] as const)('%s에서 크기와 수정 시각을 그대로 두고 바꾼 바이트를 다음 회차가 거절한다', async (side) => {
	const file = at[side](first);
	const past = new Date('2026-12-01T00:00:00Z');
	const state = async () => {
		const { ino, size, mtimeNs } = await lstat(file, { bigint: true });
		return [ino, size, mtimeNs];
	};
	await round();
	await utimes(file, past, past);
	await settle();
	const before = await state();
	await writeFile(file, contents[1]);
	await utimes(file, past, past);
	expect(await state()).toEqual(before);
	await expect(round()).rejects.toThrow(first.sha256);
	// 실패한 회차 뒤에도 기억이 되살아나지 않는다.
	await expect(round()).rejects.toThrow(first.sha256);
	expect(checked[side].has(first.sha256)).toBe(false);
	await writeFile(file, contents[0]);
	await expect(round()).resolves.toBeGreaterThan(0);
});

it('기기에서 정리한 매체를 커밋이 다시 가리키면 원격에서 다시 받고, 원격에서 사라진 것은 다시 올린다', async () => {
	await settle();
	for (const side of ['device', 'remote'] as const) {
		await unlink(at[side](first));
		expect(await round()).toBeGreaterThan(0);
		expect(await readFile(at[side](first))).toEqual(contents[0]);
	}
	await unlink(at.device(first));
	await unlink(at.remote(first));
	await expect(round()).rejects.toBeInstanceOf(MediaNotUploaded);
});

it.each(['사라지면', '바뀌면'])('새 매체를 보내는 동안 앞서 확인한 매체가 %s 올리기를 거절한다', async (what) => {
	await settle();
	const bytes = Buffer.from('<svg><!--새 매체--></svg>');
	const added = { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, type: first.type };
	await mkdir(dirname(at.device(added)), { recursive: true });
	await writeFile(at.device(added), bytes);
	const { device, remote } = await openStores();
	const during = {
		...device,
		get: async function* (object: MediaObjectJson) {
			if (what === '사라지면') await unlink(at.remote(first));
			else await writeFile(at.remote(first), contents[1]);
			yield* device.get(object);
		}
	};
	await expect(uploadMedia([...plan, added], { device: during, remote })).rejects.toThrow(first.sha256);
	expect(await readFile(at.remote(added))).toEqual(bytes);
});

it('같은 자리의 링크·이름이 둘인 파일과 링크로 바꾼 폴더는 같은 바이트여도 거절한다', async () => {
	await settle();
	const file = at.device(first);
	const aside = file + '-aside';
	await rename(file, aside);
	await symlink(aside, file);
	await expect(round()).rejects.toThrow();
	await unlink(file);
	await rename(aside, file);
	await round();

	await link(file, aside);
	await expect(round()).rejects.toThrow();
	await unlink(aside);
	await round();

	const shard = dirname(file);
	await rename(shard, shard + '-aside');
	await symlink(shard + '-aside', shard);
	await expect(round()).rejects.toThrow();
});

it.each([{ size: first.size + 1 }, { type: 'image/png' }])('다른 커밋이 같은 해시의 메타를 다르게 적으면 확인한 매체로 보지 않는다. %o', async (wrong) => {
	await settle();
	plan[0] = { ...first, ...wrong };
	try {
		await expect(round()).rejects.toThrow(first.sha256);
	} finally {
		plan[0] = first;
	}
});

it('한 저장소에서 확인한 것을 다른 저장소의 확인으로 쓰지 않고, 매체 폴더가 바뀌면 다시 읽는다', async () => {
	await settle();
	checked.remote.clear();
	expect(await round()).toBeGreaterThanOrEqual(plan.length);
	expect(await round()).toBe(0);
	const objects = dirname(dirname(at.remote(first)));
	await rename(objects, objects + '-aside');
	expect(await round()).toBeGreaterThanOrEqual(plan.length);
	expect(await readFile(at.remote(first))).toEqual(contents[0]);
});
