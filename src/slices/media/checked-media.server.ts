/**
 * 끝까지 읽어 확인한 기기 매체의 신원. 저장마다 모든 덱의 매체를 확인하므로, 그대로인 파일의 바이트를 다시 읽지 않는다. 라이브 대조와
 * 매체 동기화가 쓰는 규칙과 같다.
 */
import type { BigIntStats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';

const RECHECK_MS = 24 * 60 * 60 * 1000;
// 시각을 성기게 적는 파일 시스템에서는 읽은 바로 뒤의 변경이 같은 시각을 가질 수 있다.
const SETTLED_MS = 2000;
const LIMIT = 8192;

type State = { real: string; info: BigIntStats };

/** 파일의 경로마다 하나다. 프로세스 안에만 두므로 서버를 켠 뒤 첫 확인은 모두 읽는다. */
const checked = new Map<string, State & { type: string; at: number }>();

/** 읽지 못한 까닭은 바이트를 읽는 쪽이 알린다. */
async function stateOf(file: string): Promise<State | null> {
	try {
		const real = await realpath(file);
		const info = await lstat(real, { bigint: true });
		return info.isFile() && info.nlink === 1n ? { real, info } : null;
	} catch {
		return null;
	}
}

const same = (a: State, b: State) => a.real === b.real && a.info.dev === b.info.dev && a.info.ino === b.info.ino &&
	a.info.size === b.info.size && a.info.mtimeNs === b.info.mtimeNs && a.info.ctimeNs === b.info.ctimeNs;

/**
 * file이 앞서 확인한 그대로이면 read를 부르지 않는다. read는 확인한 파일의 실제 경로를, 확인하지 못했으면 null을 돌려준다. 다른
 * 자리에서 찾은 매체, 읽는 사이 바뀐 파일, 방금 바뀐 파일은 기억하지 않는다. 하루가 지났거나 시계가 뒤로 갔으면 다시 읽는다.
 */
export async function checkedOnce(
	file: string, { size, type }: { size: number; type: string }, read: () => Promise<string | null>
): Promise<boolean> {
	const before = await stateOf(file);
	const known = checked.get(file);
	const now = Date.now();
	if (before && known && same(known, before) && known.type === type && before.info.size === BigInt(size) &&
		now >= known.at && now - known.at < RECHECK_MS) return true;
	checked.delete(file);
	const real = await read();
	if (real === null) return false;
	const after = await stateOf(file);
	const at = Date.now();
	if (before && after?.real === real && same(before, after) && at - Number(after.info.ctimeMs) > SETTLED_MS) {
		checked.set(file, { ...after, type, at });
		for (const old of checked.keys()) {
			if (checked.size <= LIMIT) break;
			checked.delete(old);
		}
	}
	return true;
}
