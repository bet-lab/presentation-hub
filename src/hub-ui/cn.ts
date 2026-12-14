// 허브 화면의 클래스 합치기와 부품이 쓰는 타입 도움. components.json 의 utils 별칭($hub-ui/cn)이 이 파일이다.
// shadcn-svelte 레지스트리의 utils 와 같은 이름을 내보낸다. 이 리포는 any 를 쓰지 않으므로 조건의 꼴만 unknown 으로 적는다.
export { cn } from 'cn';

/** bits-ui 부품의 props 에서 child snippet 을 뺀다 */
export type WithoutChild<T> = T extends { child?: unknown } ? Omit<T, 'child'> : T;
/** props 에서 children snippet 을 뺀다 */
export type WithoutChildren<T> = T extends { children?: unknown } ? Omit<T, 'children'> : T;
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>;
/** 요소를 묶어 받는 ref prop 을 더한다 */
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null };
