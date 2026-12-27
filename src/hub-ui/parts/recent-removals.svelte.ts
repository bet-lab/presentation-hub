/** 삭제 알림을 놓쳐도 같은 탭에서 되돌릴 수 있다. 서버의 복구 조건은 알림에서 누를 때와 같다. */
import { SvelteMap } from 'svelte/reactivity';

type Entry = { name: string; restore(): void };
export const recentRemovals = new SvelteMap<string, Entry>();

/** 같은 대상을 다시 지우면 최신 삭제 한 건만 남긴다. 이전 알림으로 중복 복구할 수 없다. */
export function rememberRemoval(key: string, name: string, run: () => void) {
	const restore = () => {
		if (recentRemovals.get(key)?.restore !== restore) return;
		recentRemovals.delete(key);
		run();
	};
	recentRemovals.set(key, { name, restore });
	return restore;
}
