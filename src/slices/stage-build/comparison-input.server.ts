import { createHash } from 'node:crypto';
import { withoutNotes } from './bake-notes.wire.ts';
import type { DerivedMediaJson, OpenedDeckJson, PresenterDeckJson } from './generation.wire.ts';

/**
 * 비교 입력(주소의 comparison). 덱 목록의 input은 주소 구별용이라, 테마를 덮기 전 덱 전체와 파생본 표를 별도로 고정한다.
 * 그림을 청하는 문서(발표자 보기)와 그 주소에 답하는 쪽이 같은 값을 얻도록 여기 하나에서만 계산한다.
 * opened는 readOpenedDeck으로 다시 읽은 것이고 derived는 매체 창구가 준 표 그대로다.
 * 견본(id가 null)은 두 말로 적은 덱을 차례대로 준다. 어느 말로 그려도 한 번 읽은 입력을 쓴다.
 */
export function comparisonInput(id: string | null, opened: OpenedDeckJson | readonly OpenedDeckJson[], derived: DerivedMediaJson): string {
	return createHash('sha256').update(JSON.stringify([id, opened, derived])).digest('hex');
}

/** 자동 굽기의 입력 판이 없는 작업 공간도 노트를 뺀 덱과 파생본, 세대가 모두 같을 때만 새 그림 주소를 받는다. */
export function workspaceScreen(generation: string, deck: object, presenter: PresenterDeckJson, derived: DerivedMediaJson): string | undefined {
	const silent = withoutNotes({ deck, presenter });
	return silent ? createHash('sha256').update(JSON.stringify([generation, silent, derived])).digest('hex') : undefined;
}
