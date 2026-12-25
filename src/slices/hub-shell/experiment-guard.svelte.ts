/** 편집 탭의 저장 대기·실패·충돌이 남아 있으면 작업 사본의 주체나 내용을 바꾸지 않는다. */
import { getContext, setContext } from 'svelte';
import { page } from '$app/state';
import { choosingAt } from './pages.values.ts';

const key = Symbol('experiment-guard');

export function provideExperimentGuard(dirty: () => boolean) {
	setContext(key, dirty);
}

export function experimentGuard() {
	// 편집 화면에서 저장 상태를 확인할 수 없을 때는 쓰기 동작을 열지 않는다.
	return getContext<(() => boolean) | undefined>(key) ?? (() => (page.route.id?.endsWith('/edit') ?? false) || choosingAt(page.route.id));
}
