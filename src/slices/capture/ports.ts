// 밖에서 받는 함수의 꼴. 배선(src/apps/cli/print-deck.ts)이 내용 뿌리를 묶은 media 의 창구(openMediaShelf 의 read)를 넘긴다.

/** 매체의 바이트와 형식. 열쇠는 64자 소문자 sha256 이다. 없으면 null 이다. 매체 메타가 깨져 있으면 던진다 */
export type ReadMedia = (sha256: string) => Promise<{ bytes: Uint8Array; type: string } | null>;
