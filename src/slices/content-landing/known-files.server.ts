/** 라이브 대조가 끝까지 읽어 HEAD와 같다고 확인한 파일의 신원과, 항목을 읽은 폴더의 신원. 매체 동기화가 확인한 매체를 다시 읽지 않는 규칙과 같다. */
import type { BigIntStats } from 'node:fs';
import type { Checkout } from './checkout.server.ts';

const RECHECK_MS = 24 * 60 * 60 * 1000;
// 시각을 성기게 적는 파일 시스템에서는 읽은 바로 뒤의 변경이 같은 시각을 가질 수 있다.
const SETTLED_MS = 2000;
// 라이브와 실험의 폴더를 함께 기억한다. 지우거나 다시 등록한 폴더의 옛 기억이 쌓이지 않게 오래 대조하지 않은 것부터 잊는다.
const CHECKOUT_LIMIT = 16;

/** 읽은 객체 이름과 그때의 상태, 읽은 시각이다. */
export type KnownFile = { oid: string; stat: BigIntStats; at: number };
/** 폴더에 있던 이름과 그때의 상태, 읽은 시각이다. 항목이 늘거나 줄면 폴더의 시각이 바뀐다. */
export type KnownFolder = { names: ReadonlySet<string>; stat: BigIntStats; at: number };
type Known = { files: ReadonlyMap<string, KnownFile>; folders: ReadonlyMap<string, KnownFolder> };

/** 프로세스 안에만 둔다. 서버를 켠 뒤 첫 대조는 모든 파일을 읽는다. */
const checkouts = new Map<string, Known>();

/** 이름이 가리키는 파일과 그 상태가 모두 그대로인지 본다. */
export const unchanged = (before: BigIntStats, now: BigIntStats | undefined): boolean => now !== undefined &&
	before.dev === now.dev && before.ino === now.ino && before.size === now.size && before.mode === now.mode &&
	before.mtimeNs === now.mtimeNs && before.ctimeNs === now.ctimeNs;

/** 아직 쓸 수 있는 기억에 있는 객체 이름이다. 파일이 그대로인지는 knownFile에 지금의 상태를 주어 확인해야 한다. */
export function rememberedOid(site: Checkout, path: string): string | undefined {
	const known = checkouts.get(site.identity)?.files.get(path);
	return known && recent(known.at) ? known.oid : undefined;
}

/** 수정 시각은 되돌릴 수 있지만 변경 시각은 커널이 적는다. 하루가 지났거나 시계가 뒤로 갔으면 다시 읽는다. */
export function knownFile(site: Checkout, path: string, stat: BigIntStats): KnownFile | null {
	const known = checkouts.get(site.identity)?.files.get(path);
	return known && fresh(known, stat) && stat.isFile() && stat.nlink === 1n ? known : null;
}

/** 파일과 같은 규칙으로 폴더에 있는 이름을 이어 쓴다. */
export function knownFolder(site: Checkout, path: string, stat: BigIntStats): KnownFolder | null {
	const known = checkouts.get(site.identity)?.folders.get(path);
	return known && fresh(known, stat) && stat.isDirectory() ? known : null;
}

function recent(at: number): boolean {
	const now = Date.now();
	return now >= at && now - at < RECHECK_MS;
}

const fresh = ({ stat, at }: { stat: BigIntStats; at: number }, current: BigIntStats): boolean => recent(at) && unchanged(stat, current);

const settled = <T extends { stat: BigIntStats; at: number }>(read: ReadonlyMap<string, T>) =>
	new Map([...read].filter(([, { stat, at }]) => Number(stat.ctimeNs / 1_000_000n) < at - SETTLED_MS));

/** 읽기 앞뒤의 상태가 같은 파일과 폴더만 넘긴다. 방금 바뀐 것은 남기지 않는다. 이번 대조에 없던 경로는 잊는다. */
export function rememberDisk(site: Checkout, { files, folders }: Known): void {
	checkouts.delete(site.identity);
	checkouts.set(site.identity, { files: settled(files), folders: settled(folders) });
	for (const key of checkouts.keys()) {
		if (checkouts.size <= CHECKOUT_LIMIT) break;
		checkouts.delete(key);
	}
}
