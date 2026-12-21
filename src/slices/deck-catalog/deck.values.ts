// 배선으로 받는 판 1 덱의 JSON. 이 슬라이스에서는 매체와 발표자 노트를 읽는다.
export type DeckIssueJson = { rule: string; path: string; message: string };

/** JSON 으로 쓰고 읽을 수 있는 값 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** 배열이 아닌 JSON 객체인지. 이 슬라이스의 값 클래스와 경계가 함께 쓴다 */
export const isJsonObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);
