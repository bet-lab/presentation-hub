import { isOutdated, readServerBuild, TAB_BUILD } from './hub-build.client.ts';
import type { HubBuildJson } from './hub-build.wire.ts';
import { readServerUpdate, updateState } from './hub-update.client.ts';
import type { HubUpdateJson } from './hub-update.wire.ts';

/** 화면을 오갈 때마다 묻지 않는 간격이다. 업데이트는 아무도 쓰지 않을 때 들어와, 돌아온 순간 한 번 물으면 안다 */
const AGAIN_MS = 60_000;

/**
 * 열어 둔 탭이 도는 허브와 다른 판인지, 이 기기의 업데이트가 밀렸는지 본다. 알릴 뿐 스스로 새로고치지 않는다. 적던 글을 잃지 않게 하려는
 * 것이다
 */
export function watchHubBuild(
	urls: { build: string; update: string }, tab: HubBuildJson | null = TAB_BUILD, now: () => number = Date.now
) {
	let server = $state<HubBuildJson | null>(null);
	let update = $state.raw<{ found: HubUpdateJson; at: number } | null>(null);
	let asked = -Infinity;
	const outdated = $derived(isOutdated(tab, server));

	return {
		/** 도는 허브의 판. 아직 듣지 못했으면 이 탭이 받은 판이다 */
		get running() { return server ?? tab; },
		get tab() { return tab; },
		get outdated() { return outdated; },
		/** 업데이트 명령이 마지막으로 남긴 결과. 스스로 업데이트하지 않는 허브면 null 이다 */
		get update() { return update && { checkedAt: update.found.checkedAt, ...updateState(update.found, server ?? tab, update.at) }; },
		/** 화면을 열거나 화면으로 돌아왔을 때 부른다. 이미 다르다고 알았으면 더 묻지 않는다 */
		returned: async (): Promise<void> => {
			if (outdated || document.visibilityState === 'hidden' || now() - asked < AGAIN_MS) return;
			asked = now();
			const [build, found] = await Promise.all([readServerBuild(urls.build), readServerUpdate(urls.update)]);
			server = build ?? server;
			update = found ? { found, at: now() } : update;
		}
	};
}

export type HubBuildWatch = ReturnType<typeof watchHubBuild>;
