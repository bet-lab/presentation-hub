/** 승인과 매체 목록 검사가 끝나 실제 전송을 시작할 때만 저장소를 연다. */
import { syncSettings } from '../../platform/settings.server.ts';
import {
	downloadMedia, mediaTransferPlan, MediaStoreUnavailable, openSyncStores, uploadMedia
} from '../../slices/media/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import type { SyncMedia } from '../../slices/content-landing/index.server.ts';

/** 읽기 전용 허브에서는 포트를 만들어도 폴더나 원격을 열지 않는다. */
export function syncPorts(env: NodeJS.ProcessEnv, roots: { hubRoot: string; contentRoot: string }) {
	const { remote, mediaFolder, intervalMs, quietMs } = syncSettings(env);
	const stores = () => openSyncStores({ ...roots, mediaFolder }, readCheckout);
	const media: SyncMedia = {
		plan: mediaTransferPlan,
		download: async (objects) => downloadMedia(objects, await stores()),
		upload: async (objects) => uploadMedia(objects, await stores()),
		offline: (error) => error instanceof MediaStoreUnavailable
	};
	return { remote, media, intervalMs, quietMs };
}
