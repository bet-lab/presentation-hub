import { editLibrary, readLibrary, readLibraryFolder, themeApi } from '../library.server.ts';
import {
	mediaTransferPlan, openDeviceMediaStore, registeredObjects, verifyMedia, verifyMediaUses, type LibraryMediaUse, type MediaFileJson
} from '../../slices/media/index.server.ts';
import { serveCanvas } from '../../slices/references/index.server.ts';
import { listWorkspaces } from '../../slices/workspaces/index.server.ts';

/** 라이브러리 검사에는 파일만, 작업 공간 조회에는 서버가 정한 루트만 넘긴다. */
export const libraryApi = {
	read: readLibrary,
	themes: themeApi,
	canvas: serveCanvas,
	verifyMediaUses,
	async verifyMedia(
		root: string, commonDir: string, media: readonly MediaFileJson[], hashes: readonly string[], uses: readonly LibraryMediaUse[]
	) {
		const objects = mediaTransferPlan(media, hashes);
		verifyMediaUses(uses, objects);
		await verifyMedia(objects, await openDeviceMediaStore(root, async () => ({ commonDir, branch: null })));
	},
	async verifyRegistered(root: string, commonDir: string, media: readonly MediaFileJson[], hashes: readonly string[]) {
		await verifyMedia(registeredObjects(media, hashes), await openDeviceMediaStore(root, async () => ({ commonDir, branch: null })));
	},
	edit: editLibrary,
	folder: readLibraryFolder,
	listWorkspaces
};
