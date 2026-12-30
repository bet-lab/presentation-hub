import { isOutdated, readServerBuild, TAB_BUILD } from './hub-build.client.ts';
import type { HubBuildJson } from './hub-build.wire.ts';

/** 화면을 오갈 때마다 묻지 않는 간격이다. 업데이트는 아무도 쓰지 않을 때 들어와, 돌아온 순간 한 번 물으면 안다 */
const AGAIN_MS = 60_000;

/** 열어 둔 탭이 도는 허브와 다른 판인지 본다. 다르다고 알릴 뿐 스스로 새로고치지 않는다. 적던 글을 잃지 않게 하려는 것이다 */
export function watchHubBuild(url: string, tab: HubBuildJson | null = TAB_BUILD, now: () => number = Date.now) {
	let server = $state<HubBuildJson | null>(null);
	let asked = -Infinity;
	const outdated = $derived(isOutdated(tab, server));

	return {
		/** 도는 허브의 판. 아직 듣지 못했으면 이 탭이 받은 판이다 */
		get running() { return server ?? tab; },
		get tab() { return tab; },
		get outdated() { return outdated; },
		/** 화면으로 돌아왔을 때 부른다. 이미 다르다고 알았으면 더 묻지 않는다 */
		returned: async (): Promise<void> => {
			if (outdated || document.visibilityState === 'hidden' || now() - asked < AGAIN_MS) return;
			asked = now();
			server = await readServerBuild(url) ?? server;
		}
	};
}

export type HubBuildWatch = ReturnType<typeof watchHubBuild>;
