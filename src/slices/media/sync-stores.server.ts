/** 동기화가 승인된 라이브의 기기 폴더와 별도 원격 폴더만 한 쌍으로 연다. */
import type { ReadCheckout } from './ports.ts';
import { openDeviceMediaStore, openFolderMediaStore, type CheckedMedia } from './store-folder.server.ts';
import { separateStoreFolder } from './store-root.server.ts';
import { MediaStoreUnavailable } from './store.server.ts';

/** 두 폴더에서 따로 확인한 매체다. 서버가 도는 동안 회차 사이에 이어서 쓴다. */
export type SyncChecked = { device: CheckedMedia; remote: CheckedMedia };
type Roots = { contentRoot: string; hubRoot: string; mediaFolder: string | null };

/** 원격이 사라져도 기기에 빈 대체 폴더를 만들지 않는다. 열 때마다 워크트리와 관리 경로를 다시 대조한다. */
export async function openSyncStores({ contentRoot, hubRoot, mediaFolder }: Roots, readCheckout: ReadCheckout, checked?: SyncChecked) {
	if (!mediaFolder) throw new MediaStoreUnavailable();
	const remote = await openFolderMediaStore(mediaFolder, checked?.remote);
	const device = await openDeviceMediaStore(contentRoot, async (root) => {
		const checkout = await readCheckout(root);
		if (!checkout || checkout.branch !== 'main') return null;
		await separateStoreFolder(mediaFolder, { hubRoot, contentRoot, commonDir: checkout.commonDir });
		return checkout;
	}, checked?.device);
	return { remote, device };
}
