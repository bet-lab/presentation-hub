import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { link, lstat, mkdir, open, readdir, realpath, type FileHandle } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { gitText } from '../../platform/git.server.ts';
import { deviceMediaDir, objectFile, objectsDir, tmpDir } from './homes.server.ts';
import { ABANDONED_MS, finishPublish, removeTemporary, sweepTemporaries } from './leftover.server.ts';
import type { MediaHash } from './media-hash.values.ts';
import type { ReadCheckout } from './ports.ts';
import { inspect, isError, pin, pinStoreFolder, same } from './store-root.server.ts';
import {
	checkedBytes, consume, InvalidMediaBytes, MediaNotUploaded, MediaStoreUnavailable, storeHash, storeObject, type MediaObjectJson, type MediaStore
} from './store.server.ts';

const CHUNK = 256 * 1024;
const RECHECK_MS = 24 * 60 * 60 * 1000;
// 시각을 초 단위로 적는 파일 시스템에서는 읽은 바로 뒤의 변경이 같은 시각을 가질 수 있다.
const SETTLED_MS = 2000;

/** 서버가 도는 동안 저장소 하나에서 끝까지 읽어 확인한 매체의 신원이다. 저장소를 회차마다 새로 열어도 이어서 쓴다. */
export type CheckedMedia = Map<string, { type: string; info: BigIntStats; at: number }>;

const unchanged = (a: BigIntStats, b: BigIntStats): boolean =>
	same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

/** 기기의 쓰기 허가는 호출자가 확인한다. 실제 Git 공용 폴더에만 연결하고 작업 트리와 예제로 대체하지 않는다. */
export async function openDeviceMediaStore(contentRoot: string, readCheckout: ReadCheckout, checked?: CheckedMedia) {
	const checkRoot = await pin(contentRoot);
	const checkout = await readCheckout(contentRoot);
	if (!checkout) throw new Error('내용 리포의 작업 폴더가 아닙니다.');
	const [root, common, ...extra] = (await gitText(contentRoot, [
		'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'
	])).split('\n');
	if (extra.length || root !== contentRoot || common !== checkout.commonDir) {
		throw new Error('내용 리포의 Git 공용 폴더가 다릅니다.');
	}
	const checkCommon = await pin(common);
	const marker = join(root, '.git');
	const first = await lstat(marker, { bigint: true });
	const check = async () => {
		await checkRoot();
		await checkCommon();
		const now = await lstat(marker, { bigint: true });
		if (!(now.isDirectory() ? marker === common && same(first, now) : now.isFile() && now.nlink === 1n && unchanged(first, now))) {
			throw new Error('내용 리포의 Git 등록이 달라졌습니다.');
		}
	};
	await check();
	return folder(common, deviceMediaDir(common), check, false, checked);
}

/** 설정한 원격 폴더는 절대로 만들지 않는다. 마운트가 빠졌을 때 기기에 대신 쓰지 않는다. */
export async function openFolderMediaStore(path: string, checked?: CheckedMedia) {
	try {
		return folder(path, path, await pinStoreFolder(path), true, checked);
	} catch (error) {
		throw MediaStoreUnavailable.from(error);
	}
}

/** 매체는 이름이 하나뿐인 일반 파일이다. */
async function regular(path: string): Promise<BigIntStats | null> {
	const info = await inspect(path);
	if (info && (!info.isFile() || info.nlink !== 1n)) throw new Error('매체가 단독 일반 파일이 아닙니다.');
	return info;
}

/** 검사한 파일과 열린 파일, 읽기 전후의 크기·변경 시각을 대조한다. */
async function* readFileBytes(file: FileHandle, object: MediaObjectJson, before: BigIntStats): AsyncGenerator<Uint8Array> {
	if (before.size !== BigInt(object.size)) throw InvalidMediaBytes.of(object.sha256, '매체의 크기가 다릅니다.');
	if (!unchanged(before, await file.stat({ bigint: true }))) {
		throw new Error(`매체의 크기나 파일이 다릅니다. ${object.sha256}`);
	}
	let position = 0;
	while (position < object.size) {
		const chunk = Buffer.alloc(Math.min(object.size - position, CHUNK));
		const { bytesRead } = await file.read(chunk, 0, chunk.length, position);
		if (!bytesRead) throw InvalidMediaBytes.of(object.sha256, '매체가 중간에 끊겼습니다.');
		position += bytesRead;
		yield chunk.subarray(0, bytesRead);
	}
	if (!unchanged(before, await file.stat({ bigint: true }))) throw new Error(`읽는 동안 매체가 바뀌었습니다. ${object.sha256}`);
}

function folder(root: string, media: string, check: () => Promise<void>, remote: boolean, checked: CheckedMedia = new Map()) {
	const objects = objectsDir(media);
	const tmp = tmpDir(media);
	const known = new Map<string, BigIntStats>();
	let swept = false;
	const unavailable = (cause: unknown) => remote ? MediaStoreUnavailable.from(cause) : new Error('기기 매체 폴더에 접근할 수 없습니다.', { cause });

	/** 끊긴 뿌리와 권한 등 파일 시스템 오류를 누락·내용 불일치와 구분한다. */
	async function io<T>(run: () => Promise<T>): Promise<T> {
		try {
			return await run();
		} catch (error) {
			if (error instanceof Error && 'code' in error) throw unavailable(error);
			throw error;
		}
	}

	/** 허용한 하위 경로만 한 층씩 만든다. 읽을 때는 만들지 않는다. */
	async function directory(path: string, create = false): Promise<BigIntStats | null> {
		try {
			await check();
			let current = root;
			let result: BigIntStats | null = null;
			for (const part of relative(root, path).split(sep)) {
				current = join(current, part);
				const previous = known.get(current);
				let info = await inspect(current);
				if (!info && !previous) {
					if (!create) return null;
					try {
						await mkdir(current);
					} catch (error) {
						if (!isError(error, 'EEXIST')) throw error;
					}
					info = await inspect(current);
				}
				if (!info?.isDirectory() || (previous && !same(previous, info)) || await realpath(current) !== current) {
					throw new Error('매체 폴더가 달라졌습니다.');
				}
				known.set(current, info);
				result = info;
			}
			return result;
		} catch (error) {
			throw unavailable(error);
		}
	}

	/** 다른 쓰기가 막 이름을 건 경우 임시 이름을 떼기까지 잠깐 기다린다. 그래도 남았으면 끊긴 게시를 마저 끝낸다. */
	async function published(hash: MediaHash): Promise<BigIntStats | null> {
		const path = objectFile(objects, hash);
		for (const wait of [2, 8, 32]) {
			const info = await inspect(path);
			if (info?.nlink !== 2n || !info.isFile()) return regular(path);
			await delay(wait);
		}
		if (await directory(tmp)) await finishPublish(tmp, path, hash);
		return regular(path);
	}

	async function find(hash: MediaHash): Promise<BigIntStats | null> {
		return await directory(dirname(objectFile(objects, hash))) ? published(hash) : null;
	}

	async function* read(object: MediaObjectJson): AsyncGenerator<Uint8Array> {
		const hash = storeHash(object.sha256);
		const before = await io(() => find(hash));
		if (!before) throw remote ? MediaNotUploaded.of([hash.hex]) : InvalidMediaBytes.of(hash.hex, '매체가 없습니다.');
		const file = await io(() => open(objectFile(objects, hash), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK));
		try {
			yield* checkedBytes(object, readFileBytes(file, object, before));
			const after = await find(hash);
			if (!after || !unchanged(before, after)) throw new Error(`읽는 동안 매체가 바뀌었습니다. ${hash.hex}`);
			const at = Date.now();
			if (at - Number(after.ctimeMs) > SETTLED_MS) checked.set(hash.hex, { type: object.type, info: after, at });
		} catch (error) {
			if (error instanceof Error && 'code' in error) throw unavailable(error);
			throw error;
		} finally {
			await io(() => file.close());
		}
	}

	/**
	 * 앞서 끝까지 읽은 파일이 그 자리에 그대로 있는 것을 뺀다. 매체마다 폴더를 다시 풀지 않고 파일 상태만 한 번 본다.
	 * 없거나 바뀐 것, 메타가 다른 것, 읽은 지 하루가 지난 것은 남기고 기억도 버린다. 순서는 받은 대로다.
	 */
	async function unchecked(plan: readonly MediaObjectJson[]): Promise<MediaObjectJson[]> {
		if (!checked.size || !await directory(objects)) return [...plan];
		const names = await readdir(objects, { withFileTypes: true });
		const shards = new Set(names.filter((entry) => entry.isDirectory()).map(({ name }) => name));
		const now = Date.now();
		const settled = await Promise.all(plan.map(async ({ sha256, size, type }) => {
			const hash = storeHash(sha256);
			const known = checked.get(sha256);
			if (!known || known.type !== type || known.info.size !== BigInt(size) || !shards.has(hash.head)) return false;
			if (now < known.at || now - known.at >= RECHECK_MS) return false;
			const info = await inspect(objectFile(objects, hash));
			return !!info?.isFile() && info.nlink === 1n && unchanged(known.info, info);
		}));
		await directory(objects);
		const rest = plan.filter((_, i) => !settled[i]);
		for (const { sha256 } of rest) checked.delete(sha256);
		return rest;
	}

	async function put(object: MediaObjectJson, bytes: AsyncIterable<Uint8Array>): Promise<void> {
		const hash = storeHash(object.sha256);
		if (await find(hash)) {
			await consume(checkedBytes(object, bytes));
			return consume(read(object));
		}
		const destination = objectFile(objects, hash);
		await directory(tmp, true);
		const path = join(tmp, randomUUID());
		const file = await open(path, 'wx+', 0o600);
		let published: BigIntStats | undefined;
		try {
			const created = await file.stat({ bigint: true });
			try {
				// 기기마다 시계가 다르므로 이 저장소가 방금 매긴 시각으로 오래된 것을 가린다.
				if (!swept) await sweepTemporaries(tmp, Number(created.mtimeMs) - ABANDONED_MS);
				swept = true;
				for await (const chunk of checkedBytes(object, bytes)) await file.writeFile(chunk);
				await file.sync();
				const written = await file.stat({ bigint: true });
				await consume(checkedBytes(object, readFileBytes(file, object, written)));
				await directory(dirname(destination), true);
				await directory(tmp);
				const staged = await regular(path);
				if (!staged || !unchanged(written, staged)) throw new Error('임시 매체 파일이 달라졌습니다.');
				// rename은 먼저 쓴 쪽의 결과를 덮는다. 같은 파일 시스템 안에서 완성된 이름만 원자적으로 건다.
				try {
					await link(path, destination);
					published = written;
				} catch (error) {
					if (!isError(error, 'EEXIST')) throw error;
				}
			} finally {
				await directory(tmp);
				const own = await inspect(path);
				if (own && same(created, own)) await removeTemporary(path);
			}
		} finally {
			await file.close();
		}
		// 경합에서 먼저 걸린 다른 파일은 다시 읽는다. 직접 건 파일은 이미 읽어 검증한 파일과 대조한다.
		if (!published) return consume(read(object));
		const result = await find(hash);
		if (!result || !same(result, published) || result.size !== published.size || result.mtimeNs !== published.mtimeNs) {
			throw new Error(`공개한 매체 파일이 바뀌었습니다. ${hash.hex}`);
		}
	}

	async function list(): Promise<string[]> {
		const before = await directory(objects);
		if (!before) return [];
		const result: string[] = [];
		for (const head of await readdir(objects)) {
			if (!/^[0-9a-f]{2}$/.test(head)) throw new Error('매체 폴더 이름이 올바르지 않습니다.');
			const shard = join(objects, head);
			const start = await directory(shard);
			if (!start) throw new Error('매체 목록을 확인할 수 없습니다.');
			for (const name of await readdir(shard)) {
				const hash = storeHash(name);
				if (hash.head !== head || !await published(hash)) throw new Error('매체 목록을 확인할 수 없습니다.');
				result.push(name);
			}
			const end = await directory(shard);
			if (!end || !unchanged(start, end)) throw new Error('매체 목록이 달라졌습니다.');
		}
		const after = await directory(objects);
		if (!after || !unchanged(before, after)) throw new Error('매체 목록이 달라졌습니다.');
		return result.sort();
	}

	const store: MediaStore = {
		has: (sha256) => io(async () => (await find(storeHash(sha256))) !== null),
		get: (raw) => read(storeObject(raw)),
		put: (raw, bytes) => io(() => put(storeObject(raw), bytes)),
		list: () => io(list)
	};
	return { ...store, unchecked: (plan: readonly MediaObjectJson[]) => io(() => unchecked(plan)) };
}
