// 파일을 찾거나 읽지 못한 경우. 덱 본문 검사는 배선이 넣은 포트가 맡는다.
import type { DeckIssueJson } from './deck.values.ts';

/** 그 id 의 덱 파일이 없다 */
export function deckNotFound(id: string): DeckIssueJson {
	return { rule: 'deck-not-found', path: '', message: `덱 파일이 없다: decks/${id}/deck.json` };
}

/** 그 id 의 덱 파일을 읽지 못했다(권한, 파일 자리의 폴더 등). 글에는 내용 폴더 안의 자리와 오류 코드만 싣는다 */
export function deckUnreadable(id: string, code: string): DeckIssueJson {
	return { rule: 'deck-unreadable', path: '', message: `덱 파일을 읽지 못했다: decks/${id}/deck.json (${code}). 파일의 종류와 읽기 권한을 본다` };
}
