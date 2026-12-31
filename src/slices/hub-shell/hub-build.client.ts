import { readHubBuild, type HubBuildJson } from './hub-build.wire.ts';

declare const __HUB_BUILD__: unknown;

/** 이 탭이 받은 화면의 판. 허브가 업데이트돼도 새로고침할 때까지 바뀌지 않는다 */
export const TAB_BUILD: HubBuildJson | null = typeof __HUB_BUILD__ === 'undefined' ? null : readHubBuild(__HUB_BUILD__);

/** 다시 띄우는 동안에는 답하지 못할 수 있다. 그때는 모르는 것으로 두고 다음에 다시 묻는다 */
export async function readServerBuild(url: string, request = fetch): Promise<HubBuildJson | null> {
	try {
		const response = await request(url, { cache: 'no-store' });
		return response.ok ? readHubBuild(await response.json()) : null;
	} catch {
		return null;
	}
}

/** 태그가 붙은 커밋을 고치지 않고 빌드했을 때만 정식 릴리스다 */
export const releaseName = ({ release, edited }: HubBuildJson): string | null => release && !edited ? release.name : null;

/** 사람이 견줄 짧은 커밋. 수정이 섞였으면 같은 커밋의 다른 빌드와 구별한다 */
export const shortRevision = ({ revision, edited }: HubBuildJson): string | null =>
	revision && revision.slice(0, 9) + (edited ? ' + 수정' : '');

/** 어느 쪽이든 커밋을 모르면 다르다고 말하지 않는다 */
export const isOutdated = (tab: HubBuildJson | null, server: HubBuildJson | null): boolean =>
	!!tab?.revision && !!server?.revision && tab.revision !== server.revision;
