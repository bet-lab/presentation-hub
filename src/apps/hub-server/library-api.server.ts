import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import { readDeckShape } from '../../slices/deck-editing/index.server.ts';
import { editLibrary, readLibrary, readLibraryFolder, themeApi } from '../library.server.ts';
import {
	mediaTransferPlan, openDeviceMediaStore, registeredObjects, verifyMedia, verifyMediaUses, type LibraryMediaUse, type MediaFileJson
} from '../../slices/media/index.server.ts';
import { missingUses, planRemoval, serveCanvas } from '../../slices/references/index.server.ts';

type RemovalInput = Parameters<typeof planRemoval>;
type MissingInput = Parameters<typeof missingUses>;
const removalPorts: RemovalInput[3] = {
	library: readLibrary, origins: (files) => themeApi.read(files).origins, deck: readDeckShape, hashes: committedDeckHashes
};

/** 라이브러리와 미디어 검사에 필요한 파일과 서버가 정한 루트를 넘긴다. */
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
	removal: (files: RemovalInput[0], chosen: RemovalInput[1], requests: RemovalInput[2]) => planRemoval(files, chosen, requests, removalPorts),
	missing: (files: MissingInput[0], gone: MissingInput[1], conflicts: MissingInput[2]) => missingUses(files, gone, conflicts, removalPorts),
	folder: readLibraryFolder
};
