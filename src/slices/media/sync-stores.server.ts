/** 동기화가 승인된 라이브의 기기 폴더와, 허브끼리 매체를 주고받는 저장소를 한 쌍으로 연다. */
import type { ReadCheckout } from './ports.ts';
import { openDeviceMediaStore, openFolderMediaStore, type CheckedMedia } from './store-folder.server.ts';
import { openGitMediaStore, type LandedMedia } from './store-git.server.ts';
import { separateStoreFolder } from './store-root.server.ts';
import { MediaNotUploaded, MediaStoreUnavailable, MediaTooLarge } from './store.server.ts';

/** 자리마다 따로 확인한 매체다. 서버가 도는 동안 회차 사이에 이어서 쓴다. */
export type SyncChecked = { device: CheckedMedia; remote: CheckedMedia; landed: LandedMedia };
/** 따로 지정한 폴더이거나, 커밋을 주고받는 Git 원격의 이름이다. null이면 지정한 값을 쓸 수 없다. */
export type SyncPlace = { folder: string } | { remote: string } | null;
type Roots = { contentRoot: string; hubRoot: string; place: SyncPlace };

/** 나르다 실패한 까닭이다. 회차가 스스로 다시 시도할지와 화면에 보일 설명을 여기서 갈린 넷으로만 정한다. */
export function transferProblem(error: unknown) {
	if (error instanceof MediaStoreUnavailable) return 'offline';
	if (error instanceof MediaNotUploaded) return 'absent';
	return error instanceof MediaTooLarge ? 'oversize' : 'transfer';
}

/**
 * 서버 로그와 명령에 적을 까닭이다. 파일 시스템이나 Git 명령의 오류문에는 기기 경로가 들어 있어 코드만 적는다. 원격 설정이 틀렸다는 글은
 * 허브가 지은 것이라 그대로 보인다.
 */
export function transferReason(error: unknown): string {
	const code = error instanceof Error && 'code' in error ? error.code : null;
	if (error instanceof Error && (!('code' in error) || code === 'REMOTE_SETTING')) return error.message;
	return typeof code === 'string' || typeof code === 'number' ? `매체를 나르지 못했습니다. (${code})` : '매체를 나르지 못했습니다.';
}

/**
 * 폴더가 사라져도 기기에 빈 대체 폴더를 만들거나 Git 원격으로 넘어가지 않는다. 열 때마다 워크트리와 관리 경로를 다시 대조한다.
 * signal이 끊기면 Git 원격으로 나르던 것을 멈춘다.
 */
export async function openSyncStores(
	{ contentRoot, hubRoot, place }: Roots, readCheckout: ReadCheckout, checked?: SyncChecked, signal?: AbortSignal
) {
	if (!place) throw new MediaStoreUnavailable();
	const folder = 'folder' in place ? place.folder : null;
	const remote = 'folder' in place ? await openFolderMediaStore(place.folder, checked?.remote)
		: await openGitMediaStore(contentRoot, place.remote, { landed: checked?.landed, signal });
	const device = await openDeviceMediaStore(contentRoot, async (root) => {
		const checkout = await readCheckout(root);
		if (!checkout || checkout.branch !== 'main') return null;
		if (folder) await separateStoreFolder(folder, { hubRoot, contentRoot, commonDir: checkout.commonDir });
		return checkout;
	}, checked?.device);
	return { remote, device };
}
