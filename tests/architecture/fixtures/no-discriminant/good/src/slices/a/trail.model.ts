import type { StopIndex } from './scene-id.values.ts';

// 같은 인자로 되돌아오는 재귀 타입
export type Trail<T> = { head: T; rest?: Trail<T> };

// 값 클래스를 담은 매핑 필드는 판별 필드가 아니다
export interface Held extends Record<'at', StopIndex> {}
