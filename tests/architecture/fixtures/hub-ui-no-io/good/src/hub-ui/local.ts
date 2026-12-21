// 전역의 별칭과 같은 이름이라도 다른 범위의 매개변수와 지역 객체는 별개다.
const w = window;
export const width = w.innerWidth;
export const read = (w: { fetch(): string }): string => w.fetch();
const local = { XMLHttpRequest: 'manual', fetch: () => 'text' };
const { fetch: get } = local;
export const source = [get(), local.XMLHttpRequest, 'XMLHttpRequest'];
export type RequestType = XMLHttpRequest;
