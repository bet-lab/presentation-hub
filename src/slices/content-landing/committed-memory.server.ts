/**
 * 커밋과 파일의 이름은 내용에서 나온다. 이름이 같으면 Git을 다시 띄우지 않고 앞서 읽은 값을 쓴다. 브랜치가 지금 가리키는 커밋은 여기서
 * 알 수 없으므로 부르는 쪽이 매번 새로 읽는다. 저장과 정리는 객체가 빠지지 않았는지도 보아야 하므로 트리를 늘 Git에서 새로 읽는다. 저장은
 * 그동안 여기 있는 트리로 파일 대조를 먼저 시작한다.
 */
import type { SizedEntry } from './objects.server.ts';
import type { ObjectName } from './write.values.ts';

/** 지금 커밋과 바로 앞의 커밋들이면 충분하다. 실험을 함께 읽을 때도 셋을 넘기지 않는다. */
const MAX_TREES = 3;
const MAX_BYTES = 32 * 1024 * 1024;

const trees = new Map<string, ReadonlyMap<string, SizedEntry>>();
const bodies = new Map<string, Uint8Array>();
let total = 0;

/** 같은 이름의 커밋이라도 저장소가 다르면 그 안에 있는지 따로 확인한다. */
const treeKey = ({ commonDir }: { commonDir: string }, commit: ObjectName) => commit.text + ' ' + commonDir;

/** 다시 쓴 것을 끝으로 옮겨, 오래 쓰지 않은 것부터 지운다. */
function touch<T>(memory: Map<string, T>, key: string): T | undefined {
	const value = memory.get(key);
	if (value === undefined) return undefined;
	memory.delete(key);
	memory.set(key, value);
	return value;
}

export const recallTree = (site: { commonDir: string }, commit: ObjectName) => touch(trees, treeKey(site, commit));

export function keepTree(site: { commonDir: string }, commit: ObjectName, tree: ReadonlyMap<string, SizedEntry>): void {
	trees.set(treeKey(site, commit), tree);
	for (const key of trees.keys()) {
		if (trees.size <= MAX_TREES) break;
		trees.delete(key);
	}
}

/** 받은 쪽이 바이트를 고쳐도 기억한 값은 그대로다. */
export function recallBody(oid: string): Buffer | null {
	const bytes = touch(bodies, oid);
	return bytes ? Buffer.from(bytes) : null;
}

/** 이름과 대조를 마친 원문만 넘긴다. Git 출력의 일부를 가리키는 조각이면 출력 전체가 남으므로 복사한다. */
export function keepBody(oid: string, bytes: Uint8Array): void {
	if (bodies.has(oid) || bytes.length > MAX_BYTES / 4) return;
	bodies.set(oid, new Uint8Array(bytes));
	total += bytes.length;
	for (const [key, old] of bodies) {
		if (total <= MAX_BYTES) break;
		bodies.delete(key);
		total -= old.length;
	}
}
