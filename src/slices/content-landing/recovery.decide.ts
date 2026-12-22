/** ADR-0020의 일곱 경우를 앞에서부터 판정한다. */
import {
	BrokenRecord, CancelWrite, CheckIndex, FinishWrite, NoRecord, PreserveRecord, ReviewChanges,
	type Journal, type Recovery
} from './write.model.ts';
import type { ObjectName, WritePath } from './write.values.ts';

/**
 * different는 HEAD와 다른 파일 전체다. unknown은 기록 안에서 양쪽 어느 것과도
 * 같지 않은 파일이다. 목록을 모두 얻기 전에 일부만 복구해도 된다고 결론짓지 않는다.
 */
export function decideRecovery(
	head: ObjectName,
	record: Journal,
	different: readonly WritePath[],
	unknown: readonly WritePath[]
): Recovery {
	if (record instanceof NoRecord) return different.length ? new ReviewChanges() : new CheckIndex();
	if (record instanceof BrokenRecord) return new PreserveRecord();
	if (head.text !== record.from.text && head.text !== record.to.text) return new PreserveRecord();
	const included = new Set(record.paths.map((path) => path.text));
	if (different.some((path) => !included.has(path.text))) return new PreserveRecord();
	if (unknown.length) return new PreserveRecord();
	return head.text === record.from.text ? new CancelWrite() : new FinishWrite();
}
