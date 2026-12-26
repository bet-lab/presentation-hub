/** 콘텐츠의 Git 원격으로 매체를 묶어 나르는 길을 이 기기의 bare 저장소에서 검증한다. 네 연산의 계약은 계약 테스트가 따로 본다. */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openDeviceMediaStore } from '../../src/slices/media/store-folder.server.ts';
import { batches, openGitMediaStore, type LandedMedia } from '../../src/slices/media/store-git.server.ts';
import { createMemoryMediaStore } from '../../src/slices/media/store-memory.server.ts';
import {
	MEDIA_FILE_LIMIT, MediaNotUploaded, MediaStoreUnavailable, MediaTooLarge, type MediaObjectJson
} from '../../src/slices/media/store.server.ts';
import { downloadMedia, uploadMedia, verifyMedia } from '../../src/slices/media/transfer.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

type Item = { bytes: Buffer; object: MediaObjectJson };

/** 번호마다 바이트가 다른 작은 그림이다. */
function picture(n: number): Item {
	const bytes = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${n + 1}" height="1"/>`);
	return { bytes, object: { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, type: 'image/svg+xml' } };
}

async function* once(bytes: Uint8Array) {
	yield bytes;
}

/** 원격 하나와, 그 원격을 복제한 두 기기다. 나르는 동안의 임시 폴더도 이 시험의 폴더 안에 둔다. */
async function devices() {
	const { dir, cleanup } = await tempDir('ph-media-git-');
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await cleanup();
	});
	const scratch = join(dir, 'scratch');
	await mkdir(scratch);
	vi.stubEnv('TMPDIR', scratch);
	const remote = join(dir, 'remote.git');
	const git = gitIn(dir);
	await git('init', '--quiet', '--bare', '-b', 'main', remote);
	await git('init', '--quiet', '-b', 'main', 'one');
	const a = gitIn(join(dir, 'one'));
	await a('commit', '--quiet', '--allow-empty', '-m', '첫 내용');
	await a('remote', 'add', 'origin', remote);
	await a('push', '--quiet', 'origin', 'main');
	await git('clone', '--quiet', '--no-local', remote, 'two');
	const device = async (name: string) => {
		const root = join(dir, name);
		const landed: LandedMedia = new Map();
		const store = await openDeviceMediaStore(root, readCheckout);
		const stores = async (signal?: AbortSignal) => ({ device: store, remote: await openGitMediaStore(root, 'origin', { landed, signal }) });
		const add = async (items: readonly Item[]) => {
			for (const { bytes, object } of items) await store.put(object, once(bytes));
		};
		return { root, git: gitIn(root), store, stores, add };
	};
	/** git 앞에 끼워 넣은 스크립트로 push의 앞뒤에서만 장애를 일으키고, 원격에 보낸 명령을 적는다. */
	async function inject(script: string) {
		const bin = join(dir, 'bin');
		const log = join(dir, 'log');
		await mkdir(bin, { recursive: true });
		await writeFile(log, '');
		await writeFile(join(bin, 'git'), [
			'#!/bin/sh', 'export PATH="${PATH#*:}"', `log='${log}'`,
			'case " $* " in *" push "*) printf "%s\\n" "$*" >> "$log"; pushes=$(wc -l < "$log"); ' + script + ';; esac', 'exec git "$@"', ''
		].join('\n'), { mode: 0o755 });
		vi.stubEnv('PATH', bin + delimiter + (process.env.PATH ?? ''));
		return async () => (await readFile(log, 'utf8')).split('\n').slice(0, -1).map((line) => line.match(/refs\/hub\/media\/[0-9a-f]{64}/g) ?? []);
	}
	return { dir, scratch, remote, bare: gitIn(remote), one: await device('one'), two: await device('two'), inject };
}

const objectsOf = (items: readonly Item[]) => items.map(({ object }) => object);

it('한 기기가 올린 매체를 다른 기기가 받는다. 콘텐츠 저장소의 객체·ref와 새 복제본은 그대로다', async () => {
	const { dir, scratch, remote, bare, one, two } = await devices();
	const items = [picture(1), picture(2), picture(3)];
	const state = async (at: typeof one) => [await at.git('count-objects', '-v'), await at.git('for-each-ref')];
	const before = [await state(one), await state(two)];
	await one.add(items);
	await uploadMedia(objectsOf(items), await one.stores());
	await downloadMedia(objectsOf(items), await two.stores());
	await verifyMedia(objectsOf(items), two.store);
	expect([await state(one), await state(two)]).toEqual(before);
	expect(await readdir(scratch)).toEqual([]);
	const refs = (await bare('for-each-ref', '--format=%(objecttype) %(refname)', 'refs/hub/')).trimEnd().split('\n');
	expect(refs.sort()).toEqual(items.map(({ object }) => 'blob refs/hub/media/' + object.sha256).sort());
	await gitIn(dir)('clone', '--quiet', '--no-local', remote, 'fresh');
	const fresh = gitIn(join(dir, 'fresh'));
	expect(await fresh('for-each-ref', 'refs/hub/')).toBe('');
	expect(await fresh('rev-list', '--all', '--objects')).toBe(await one.git('rev-list', 'main', '--objects'));
	expect(await fresh('count-objects', '-v')).toContain('in-pack: 2\n');
});

it('이미 확인한 매체뿐이면 원격에 묻지 않고, 새 서버는 목록과 이름만 대조해 다시 보내지 않는다', async () => {
	const { remote, one, inject } = await devices();
	const items = [picture(1), picture(2)];
	await one.add(items);
	const sent = await inject(':');
	await uploadMedia(objectsOf(items), await one.stores());
	expect(await sent()).toHaveLength(1);
	const restarted = { device: one.store, remote: await openGitMediaStore(one.root, 'origin') };
	await uploadMedia(objectsOf(items), restarted);
	expect(await sent()).toHaveLength(1);
	const later = [...items, picture(3)];
	await one.add([picture(3)]);
	await uploadMedia(objectsOf(later), await one.stores());
	expect((await sent()).slice(1)).toEqual([['refs/hub/media/' + picture(3).object.sha256]]);
	await rename(remote, remote + '-offline');
	await uploadMedia(objectsOf(later), await one.stores());
});

it('원격의 이름은 그대로 두고 주소만 바꾸면 앞의 원격에서 확인한 것을 믿지 않고 새 원격에 올린다', async () => {
	const { dir, one } = await devices();
	const item = picture(1);
	await one.add([item]);
	await uploadMedia([item.object], await one.stores());
	const moved = join(dir, 'moved.git');
	await gitIn(dir)('init', '--quiet', '--bare', '-b', 'main', moved);
	await one.git('remote', 'set-url', 'origin', moved);
	await uploadMedia([item.object], await one.stores());
	expect((await gitIn(moved)('for-each-ref', '--format=%(refname)', 'refs/hub/')).trim()).toBe('refs/hub/media/' + item.object.sha256);
});

it('올리다 끊기면 끝난 묶음은 남고 다음에는 나머지만 보낸다', async () => {
	const { bare, one, two, inject, scratch } = await devices();
	const items = Array.from({ length: 230 }, (_, n) => picture(n));
	await one.add(items);
	const sent = await inject('[ "$pushes" -ne 2 ] || exit 1');
	await expect(uploadMedia(objectsOf(items), await one.stores())).rejects.toThrow('원격이 매체를 받지 않았습니다.');
	const count = async () => (await bare('for-each-ref', '--format=x', 'refs/hub/media/')).trimEnd().split('\n').length;
	expect(await count()).toBe(200);
	expect(await readdir(scratch)).toEqual([]);
	// 서버를 다시 켜 기억을 잃어도 원격의 목록으로 이어 간다.
	await uploadMedia(objectsOf(items), { device: one.store, remote: await openGitMediaStore(one.root, 'origin') });
	expect((await sent()).map((refs) => refs.length)).toEqual([200, 30, 30]);
	expect(await count()).toBe(230);
	await downloadMedia(objectsOf(items), await two.stores());
	expect(await two.store.list()).toHaveLength(230);
});

it('원격이 받은 뒤 답만 잃었거나 두 허브가 같은 매체를 함께 올려도 성공으로 끝낸다', async () => {
	const { one, two, inject } = await devices();
	const items = [picture(1), picture(2)];
	for (const device of [one, two]) await device.add(items);
	await Promise.all([one, two].map(async (device) => uploadMedia(objectsOf(items), await device.stores())));
	await one.add([picture(3)]);
	await inject('git "$@"; exit 1');
	await uploadMedia([picture(3).object], await one.stores());
	expect(await (await two.stores()).remote.list()).toEqual(objectsOf([...items, picture(3)]).map(({ sha256 }) => sha256).sort());
});

it('원격에 없는 매체가 있으면 있는 것을 모두 받은 뒤 빠진 것을 알리고, 올라오면 그것만 받는다', async () => {
	const { one, two } = await devices();
	const items = [picture(1), picture(2), picture(3)];
	await one.add([items[0], items[2]]);
	await uploadMedia(objectsOf([items[0], items[2]]), await one.stores());
	const failure = await downloadMedia(objectsOf(items), await two.stores()).catch((error: unknown) => error);
	expect(failure).toBeInstanceOf(MediaNotUploaded);
	expect(String(failure)).toMatch(new RegExp('있습니다\\. ' + items[1].object.sha256 + '$'));
	expect(await two.store.list()).toEqual(objectsOf([items[0], items[2]]).map(({ sha256 }) => sha256).sort());
	await one.add([items[1]]);
	await uploadMedia([items[1].object], await one.stores());
	const received: string[] = [];
	const { remote } = await two.stores();
	await downloadMedia(objectsOf(items), { device: two.store, remote: {
		...remote, receive: async (objects, to) => {
			received.push(...objects.map(({ sha256 }) => sha256));
			await remote.receive(objects, to);
		}
	} });
	expect(received).toEqual([items[1].object.sha256]);
	expect(await two.store.list()).toHaveLength(3);
});

it('같은 이름의 ref가 다른 바이트를 가리키면 올리지도 받지도 않고 기존 ref를 바꾸지 않는다', async () => {
	const { bare, one, two, remote } = await devices();
	const [good, other] = [picture(1), picture(2)];
	await writeFile(join(remote, 'other'), other.bytes);
	const wrong = (await bare('hash-object', '-w', 'other')).trim();
	const ref = 'refs/hub/media/' + good.object.sha256;
	await bare('update-ref', ref, wrong);
	await one.add([good]);
	await expect(uploadMedia([good.object], await one.stores())).rejects.toThrow(good.object.sha256);
	await expect(downloadMedia([good.object], await two.stores())).rejects.toThrow(good.object.sha256);
	expect(await two.store.list()).toEqual([]);
	expect((await bare('rev-parse', ref)).trim()).toBe(wrong);
});

it('100 MiB를 1바이트라도 넘는 매체가 있으면 바이트를 읽거나 보내기 전에 거절한다', async () => {
	const { one, inject } = await devices();
	const { remote } = await one.stores();
	const sent = await inject(':');
	const read = vi.fn(() => { throw new Error('읽기 시작'); });
	const sized = (size: number): MediaObjectJson => ({ sha256: 'a'.repeat(64), size, type: 'video/mp4' });
	await expect(remote.send([picture(1).object, sized(MEDIA_FILE_LIMIT + 1)], { get: read })).rejects.toBeInstanceOf(MediaTooLarge);
	expect(read).not.toHaveBeenCalled();
	await expect(remote.send([sized(MEDIA_FILE_LIMIT)], { get: read })).rejects.toThrow('읽기 시작');
	expect(await sent()).toEqual([]);
});

it('원격에 닿지 못하거나 서버가 전송을 끊으면 연결 실패로 알린다', async () => {
	const { one, two, remote } = await devices();
	const item = picture(1);
	await one.add([item]);
	const stopped = AbortSignal.abort();
	await expect(uploadMedia([item.object], await one.stores(stopped))).rejects.toBeInstanceOf(MediaStoreUnavailable);
	await rename(remote, remote + '-offline');
	for (const run of [
		async () => uploadMedia([item.object], await one.stores()), async () => downloadMedia([item.object], await two.stores()),
		async () => (await one.stores()).remote.list()
	]) await expect(run()).rejects.toBeInstanceOf(MediaStoreUnavailable);
	await rename(remote + '-offline', remote);
	await uploadMedia([item.object], await one.stores());
});

it('고른 매체의 ref만 지우고 다시 올릴 수 있다', async () => {
	const { one } = await devices();
	const items = [picture(1), picture(2), picture(3)];
	await one.add(items);
	const { remote } = await one.stores();
	await uploadMedia(objectsOf(items), { device: one.store, remote });
	expect(await remote.remove([items[0].object.sha256, items[2].object.sha256, 'f'.repeat(64)])).toBe(2);
	expect(await remote.list()).toEqual([items[1].object.sha256]);
	await uploadMedia(objectsOf(items), { device: one.store, remote });
	expect(await remote.list()).toHaveLength(3);
});

it('어떤 크기의 목록도 차례를 바꾸거나 빠뜨리지 않고 한도 안에서 나눈다', () => {
	const MiB = 1024 * 1024;
	// 씨앗을 고정한 선형 합동 생성기다. 실패하면 같은 목록으로 다시 볼 수 있다.
	let seed = 20261225;
	const random = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
	for (let round = 0; round < 200; round++) {
		const scale = [10, MiB, 40 * MiB, MEDIA_FILE_LIMIT][round % 4];
		const objects = Array.from({ length: random(500) }, (_, n) => ({ sha256: String(n), size: 1 + random(scale), type: 'image/png' }));
		const split = [...batches(objects)];
		expect(split.flat()).toEqual(objects);
		for (const batch of split) {
			expect(batch.length).toBeLessThanOrEqual(200);
			expect(batch.length === 1 || batch.reduce((bytes, { size }) => bytes + size, 0) <= 64 * MiB).toBe(true);
		}
	}
});

it('메모리의 기기에서 보내도 같은 바이트가 도착한다', async () => {
	const { one } = await devices();
	const memory = createMemoryMediaStore();
	const item = picture(7);
	await memory.put(item.object, once(item.bytes));
	const { remote } = await one.stores();
	await uploadMedia([item.object], { device: memory, remote });
	const chunks = [];
	for await (const chunk of remote.get(item.object)) chunks.push(chunk);
	expect(Buffer.concat(chunks)).toEqual(item.bytes);
});
