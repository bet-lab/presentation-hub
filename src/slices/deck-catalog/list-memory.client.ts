// 이 탭에서 마지막으로 받은 덱 목록. 화면을 떠났다 돌아오면 먼저 그려, 문서의 높이가 처음부터 있어야 되는 스크롤 되살리기가 듣는다.
import type { DeckListJson } from './list.wire.ts';

const lists = new Map<string, DeckListJson>();
let turns = 0;

/** 서버에서는 기억하는 쪽이 부르지 않으므로 늘 비어 있다 */
export const recallList = (listUrl: string): DeckListJson | null => lists.get(listUrl) ?? null;

export const rememberList = (listUrl: string, list: DeckListJson): void => void lists.set(listUrl, list);

/** 작업 공간의 그림을 다시 청하는 차례. 화면을 떠났다 돌아와도 앞에 쓴 차례를 다시 쓰지 않아, 떠나기 전의 그림이 남지 않는다 */
export const nextPictureTurn = (): number => (turns += 1);
