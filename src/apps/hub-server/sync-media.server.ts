/** 승인과 매체 목록 검사가 끝나 실제 전송을 시작할 때만 저장소를 연다. */
import { requestApi } from '../requests.server.ts';
import { readLibrary, themeApi } from '../library.server.ts';
import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import { syncSettings } from '../../platform/settings.server.ts';
import {
	contentTransferPlan, downloadMedia, MediaStoreUnavailable, openSyncStores, uploadMedia
} from '../../slices/media/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { checkedReferences, type SyncMedia } from '../../slices/content-landing/index.server.ts';

/** 읽기 전용 허브에서는 포트를 만들어도 폴더나 원격을 열지 않는다. */
export function syncPorts(env: NodeJS.ProcessEnv, roots: { hubRoot: string; contentRoot: string }) {
	const { remote, mediaFolder, intervalMs, quietMs } = syncSettings(env);
	const stores = () => openSyncStores({ ...roots, mediaFolder }, readCheckout);
	const media: SyncMedia = {
		checkRequests: async (files) => (await requestApi(roots.hubRoot).open(null, files)).rows.every((row) => !row.issues.length),
		plan: (files, library, decks, themes) => contentTransferPlan(
			files, checkedReferences(readLibrary(library), themeApi.read([...library, ...themes]).issues), committedDeckHashes(decks)
		),
		download: async (objects) => downloadMedia(objects, await stores()),
		upload: async (objects) => uploadMedia(objects, await stores()),
		offline: (error) => error instanceof MediaStoreUnavailable
	};
	return { remote, media, intervalMs, quietMs };
}
