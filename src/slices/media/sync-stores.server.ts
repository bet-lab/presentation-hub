/** 동기화가 승인된 라이브의 기기 폴더와 별도 원격 폴더만 한 쌍으로 연다. */
import type { ReadCheckout } from './ports.ts';
import { openDeviceMediaStore, openFolderMediaStore } from './store-folder.server.ts';
import { separateStoreFolder } from './store-root.server.ts';
import { MediaStoreUnavailable } from './store.server.ts';

type Roots = { contentRoot: string; hubRoot: string; mediaFolder: string | null };

/** 원격이 사라져도 기기에 빈 대체 폴더를 만들지 않는다. 열 때마다 워크트리와 관리 경로를 다시 대조한다. */
export async function openSyncStores({ contentRoot, hubRoot, mediaFolder }: Roots, readCheckout: ReadCheckout) {
	if (!mediaFolder) throw new MediaStoreUnavailable();
	const remote = await openFolderMediaStore(mediaFolder);
	const device = await openDeviceMediaStore(contentRoot, async (root) => {
		const checkout = await readCheckout(root);
		if (!checkout || checkout.branch !== 'main') return null;
		await separateStoreFolder(mediaFolder, { hubRoot, contentRoot, commonDir: checkout.commonDir });
		return checkout;
	});
	return { remote, device };
}
