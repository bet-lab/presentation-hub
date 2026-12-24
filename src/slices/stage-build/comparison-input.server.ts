import { createHash } from 'node:crypto';
import type { DerivedMediaJson, OpenedDeckJson } from './generation.wire.ts';

/**
 * 비교 입력(주소의 comparison). 덱 목록의 input은 주소 구별용이라, 테마를 덮기 전 덱 전체와 파생본 표를 별도로 고정한다.
 * 그림을 청하는 문서(발표자 보기)와 그 주소에 답하는 쪽이 같은 값을 얻도록 여기 하나에서만 계산한다.
 * opened는 readOpenedDeck으로 다시 읽은 것이고 derived는 매체 창구가 준 표 그대로다.
 */
export function comparisonInput(id: string | null, opened: OpenedDeckJson, derived: DerivedMediaJson): string {
	return createHash('sha256').update(JSON.stringify([id, opened, derived])).digest('hex');
}
