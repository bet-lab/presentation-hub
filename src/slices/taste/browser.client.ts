/** 목록에서도 파일 읽기와 동일한 묶음·진술 검사를 통과해야 그린다. */
import { readRefSet } from './set.wire.ts';
import { readTasteStatement } from './statement.wire.ts';
import type { PieceListJson } from './set.values.ts';

/** 조각을 실제 항목 목록과 대조한다. */
export function group(id: string, raw: unknown, targets: PieceListJson[]) {
	const result = readRefSet(`library/sets/${id}.json`, raw, targets);
	return result.ok ? result.value : null;
}

/** 진술이 가리키는 묶음이 존재해야 한다. */
export function statement(id: string, raw: unknown, sets: string[]) {
	const result = readTasteStatement(`library/statements/${id}.json`, raw, sets);
	return result.ok ? result.value : null;
}
