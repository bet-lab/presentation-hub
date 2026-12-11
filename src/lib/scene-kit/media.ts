import { getContext, setContext } from 'svelte';
import type { MediaRef } from './types.ts';

const KEY = Symbol.for('presentation-hub.media');

// 셸이 부른다. 장면 아래 컴포넌트 트리에 해석기를 건다.
export function provideMedia(resolve: (ref: MediaRef) => string): void {
	setContext(KEY, resolve);
}

// 장면이 초기화 때 부른다.
export function useMedia(): (ref: MediaRef) => string {
	const resolve = getContext<((ref: MediaRef) => string) | undefined>(KEY);
	if (!resolve) throw new Error('useMedia 는 셸이 매체 해석기를 건 장면 안에서만 쓸 수 있다');
	return resolve;
}
