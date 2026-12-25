/** 라이브 대조가 끝까지 읽어 HEAD와 같다고 확인한 파일의 신원. 매체 동기화가 확인한 매체를 다시 읽지 않는 규칙과 같다. */
import type { BigIntStats } from 'node:fs';
import type { Checkout } from './checkout.server.ts';

const RECHECK_MS = 24 * 60 * 60 * 1000;
// 시각을 성기게 적는 파일 시스템에서는 읽은 바로 뒤의 변경이 같은 시각을 가질 수 있다.
const SETTLED_MS = 2000;
// 라이브와 실험의 폴더를 함께 기억한다. 지우거나 다시 등록한 폴더의 옛 기억이 쌓이지 않게 오래 대조하지 않은 것부터 잊는다.
const CHECKOUT_LIMIT = 16;

/** 읽은 객체 이름과 그때의 상태, 읽은 시각이다. */
export type KnownFile = { oid: string; stat: BigIntStats; at: number };

/** 프로세스 안에만 둔다. 서버를 켠 뒤 첫 대조는 모든 파일을 읽는다. */
const checkouts = new Map<string, Map<string, KnownFile>>();

/** 이름이 가리키는 파일과 그 상태가 모두 그대로인지 본다. */
export const unchanged = (before: BigIntStats, now: BigIntStats | undefined): boolean => now !== undefined &&
	before.dev === now.dev && before.ino === now.ino && before.size === now.size && before.mode === now.mode &&
	before.mtimeNs === now.mtimeNs && before.ctimeNs === now.ctimeNs;

/** 수정 시각은 되돌릴 수 있지만 변경 시각은 커널이 적는다. 하루가 지났거나 시계가 뒤로 갔으면 다시 읽는다. */
export function knownFile(site: Checkout, path: string, stat: BigIntStats): KnownFile | null {
	const known = checkouts.get(site.identity)?.get(path);
	const now = Date.now();
	return known && now >= known.at && now - known.at < RECHECK_MS && stat.isFile() && stat.nlink === 1n &&
		unchanged(known.stat, stat) ? known : null;
}

/** 읽기 앞뒤의 상태가 같은 파일만 넘긴다. 방금 바뀐 파일은 남기지 않는다. 이번 대조에 없던 경로는 잊는다. */
export function rememberFiles(site: Checkout, files: ReadonlyMap<string, KnownFile>): void {
	const kept = new Map<string, KnownFile>();
	for (const [path, file] of files) {
		if (Number(file.stat.ctimeNs / 1_000_000n) < file.at - SETTLED_MS) kept.set(path, file);
	}
	checkouts.delete(site.identity);
	checkouts.set(site.identity, kept);
	for (const key of checkouts.keys()) {
		if (checkouts.size <= CHECKOUT_LIMIT) break;
		checkouts.delete(key);
	}
}
