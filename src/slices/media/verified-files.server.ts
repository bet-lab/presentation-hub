/**
 * 바이트를 끝까지 읽어 해시와 형식을 확인한 매체 파일의 기억. 저장할 때마다 창구를 새로 열어 내용의 매체를 모두 확인하므로, 파일이 그대로인
 * 동안에는 앞의 확인을 쓴다. 매체 동기화가 확인한 매체를 다시 읽지 않는 규칙(store-folder.server.ts)과 같다.
 */
import type { BigIntStats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import type { MediaType } from './media-hash.values.ts';

const RECHECK_MS = 24 * 60 * 60 * 1000;
// 시각을 성기게 적는 파일 시스템에서는 읽은 바로 뒤의 변경이 같은 시각을 가질 수 있다.
const SETTLED_MS = 2000;
const LIMIT = 4096;

/** 프로세스 안에만 둔다. 서버를 켠 뒤 첫 확인은 모두 읽는다. 열쇠는 링크를 푼 실제 경로다. */
const verified = new Map<string, { sha: string; type: MediaType | Promise<MediaType | null>; info: BigIntStats; at: number }>();

const unchanged = (a: BigIntStats, b: BigIntStats): boolean =>
	a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.nlink === b.nlink && a.size === b.size &&
	a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

const inspect = (file: string): Promise<BigIntStats | null> => lstat(file, { bigint: true }).catch(() => null);

/**
 * file의 바이트가 sha와 같은 것으로 확인된 형식. 확인한 뒤로 상태가 달라졌거나 하루가 지났으면 read로 다시 읽는다. read는 해시까지 맞을 때만
 * 형식을 준다. 통과하지 못한 답은 기억하지 않는다.
 */
export async function verifiedType(file: string, sha: string, read: () => Promise<MediaType | null>): Promise<MediaType | null> {
	const before = await inspect(file);
	const at = Date.now();
	const known = verified.get(file);
	if (before?.isFile() && known?.sha === sha && at >= known.at && at - known.at < RECHECK_MS && unchanged(known.info, before)) {
		if (!(known.type instanceof Promise)) return known.type;
		// 준비와 저장이 겹치면 같은 파일의 읽기만 나눈다. 실패나 바꿔치기는 저장이 직접 다시 확인한다.
		const type = await known.type.catch(() => null);
		const after = await inspect(file);
		if (type && after && unchanged(before, after)) return type;
		return verifiedType(file, sha, read);
	}
	if (!before?.isFile() || at - Number(before.ctimeMs) <= SETTLED_MS) {
		verified.delete(file);
		return read();
	}
	const pending = { sha, type: read(), info: before, at };
	verified.set(file, pending);
	for (const old of verified.keys()) {
		if (verified.size <= LIMIT) break;
		verified.delete(old);
	}
	try {
		const type = await pending.type;
		if (!type) return null;
		const after = await inspect(file);
		if (after && unchanged(before, after) && verified.get(file) === pending) verified.set(file, { ...pending, type });
		return type;
	} finally {
		if (verified.get(file) === pending) verified.delete(file);
	}
}
