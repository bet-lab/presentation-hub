import type { Mark } from './marks.wire.ts';

export const requestPrefix = 'ph-presenter:mark-request:1:';

/** 발표 사본에서도 원래 덱에 남긴 전송 기록을 읽는다. 이 값은 저장소 키로만 쓴다. */
export function requestKey({ workspace, deck, id }: Pick<Mark, 'workspace' | 'deck' | 'id'>) {
	return requestPrefix + (workspace ? '/w/' + workspace : '') + '/decks/' + deck + ':' + id;
}
