/** 승인과 매체 목록 검사가 끝나 실제 전송을 시작할 때만 저장소를 연다. */
import { requestApi } from '../requests.server.ts';
import { readLibrary, themeApi } from '../library.server.ts';
import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import { syncSettings } from '../../platform/settings.server.ts';
import {
	contentTransferPlan, downloadMedia, offerMedia, openSyncStores, transferProblem, transferReason, uploadMedia, type SyncChecked
} from '../../slices/media/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { checkedReferences, type SyncMedia } from '../../slices/content-landing/index.server.ts';

/** 읽기 전용 허브에서는 포트를 만들어도 폴더나 원격을 열지 않는다. */
export function syncPorts(env: NodeJS.ProcessEnv, roots: { hubRoot: string; contentRoot: string }) {
	const { remote, mediaPlace, intervalMs, quietMs } = syncSettings(env);
	// 서버를 다시 시작하면 첫 회차가 모두 다시 읽는다.
	const checked: SyncChecked = { device: new Map(), remote: new Map(), landed: new Map() };
	const stopping = new AbortController();
	const stores = () => openSyncStores({ ...roots, place: mediaPlace }, readCheckout, checked, stopping.signal);
	const requests = requestApi(roots.hubRoot);
	const media: SyncMedia = {
		readRequests: requests.read, sameRequest: requests.sameRequest,
		plan: (files, library, decks, themes, carried) => contentTransferPlan(
			files, checkedReferences(readLibrary(library), themeApi.read([...library, ...themes]).issues), committedDeckHashes(decks), carried
		),
		download: async (objects) => downloadMedia(objects, await stores()),
		upload: async (objects) => uploadMedia(objects, await stores()),
		offer: async (objects) => offerMedia(objects, await stores()),
		problem: transferProblem,
		reason: transferReason,
		stop: () => stopping.abort()
	};
	return { remote, media, intervalMs, quietMs };
}
