/** 편집 탭의 저장 대기·실패·충돌이 남아 있으면 작업 사본의 주체나 내용을 바꾸지 않는다. */
import { getContext, setContext } from 'svelte';

const key = Symbol('experiment-guard');

export function provideExperimentGuard(dirty: () => boolean) {
	setContext(key, dirty);
}

export function experimentGuard() {
	return getContext<(() => boolean) | undefined>(key) ?? (() => false);
}
