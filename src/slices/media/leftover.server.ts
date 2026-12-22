/** 강제 종료로 매체 폴더의 tmp에 남은 이름만 다룬다. 허브가 붙인 이름이 아니거나 확인할 수 없으면 그대로 둔다. */
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { MediaHash } from './media-hash.values.ts';

/** 저장소는 난수로 만든 <uuid>, 매체 추가 명령은 <pid>-<16자>를 쓴다. 그 규칙으로 나올 수 없는 이름은 다른 사람의 파일이다. */
const temporaryName = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[1-9]\d*-[0-9a-f]{16})$/;
export const isTemporary = (name: string) => temporaryName.test(name);

/** 쓰는 동안에는 수정 시각이 계속 바뀐다. 하루 동안 그대로인 임시 파일만 끊긴 것으로 본다. */
export const ABANDONED_MS = 86_400_000;

/** 다른 기기나 명령이 먼저 뗀 이름은 이미 끝난 것이다. */
async function unlessGone<T>(work: Promise<T>): Promise<T | null> {
	try {
		return await work;
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
}

const inspect = (path: string) => unlessGone(lstat(path, { bigint: true }));
export const removeTemporary = (path: string) => unlessGone(unlink(path));

async function temporaries(tmp: string): Promise<string[]> {
	const names = await unlessGone(readdir(tmp)) ?? [];
	return names.filter(isTemporary).map((name) => join(tmp, name));
}

const same = (a: BigIntStats, b: BigIntStats | null) =>
	b !== null && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs;

async function matches(path: string, first: BigIntStats, hash: MediaHash): Promise<boolean> {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		if (!same(first, await file.stat({ bigint: true }))) return false;
		const hashing = createHash('sha256');
		for await (const chunk of file.createReadStream({ autoClose: false })) hashing.update(chunk);
		return hashing.digest('hex') === hash.hex && same(first, await file.stat({ bigint: true }));
	} finally {
		await file.close();
	}
}

/**
 * 이름을 건 뒤 임시 이름을 떼지 못한 매체를 마저 끝낸다. 이름은 다 쓴 뒤에만 걸리므로, 같은 파일이고 해시가 맞으면
 * 쓰던 쪽이 살아 있어도 임시 이름을 먼저 떼는 데 문제가 없다. 그래서 여기에는 시각 기준이 없다.
 */
export async function finishPublish(tmp: string, path: string, hash: MediaHash): Promise<void> {
	const object = await inspect(path);
	if (!object?.isFile() || object.nlink !== 2n) return;
	for (const temporary of await temporaries(tmp)) {
		if (!same(object, await inspect(temporary))) continue;
		if (await matches(path, object, hash) && same(object, await inspect(temporary))) await removeTemporary(temporary);
		return;
	}
}

/**
 * 게시하지 못하고 before(밀리초) 전에 멈춘 임시 파일을 치운다. before는 그 폴더의 시각을 매기는 시계로 계산해야 한다.
 * 멈춰 있던 쓰기의 파일을 치웠더라도 그쪽은 이름을 걸지 못하고 실패할 뿐이라 다시 시도하면 된다.
 * 다른 사람의 파일이라 치우지 못했어도 새 매체를 넣는 일은 막지 않는다.
 */
export async function sweepTemporaries(tmp: string, before: number): Promise<void> {
	for (const path of await temporaries(tmp)) {
		try {
			const info = await inspect(path);
			if (info?.isFile() && info.nlink === 1n && info.mtimeMs < BigInt(Math.floor(before))) await removeTemporary(path);
		} catch {
			// 다음에 넣거나 정리할 때 다시 본다.
		}
	}
}
