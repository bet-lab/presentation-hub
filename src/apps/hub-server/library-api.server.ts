/** 참고 자료의 조회·편집과 보관 커밋의 등록 매체 검증을 연결한다. */
import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import { readDeckShape } from '../../slices/deck-editing/index.server.ts';
import { editLibrary, readLibrary, readLibraryFolder, themeApi } from '../library.server.ts';
import {
	mediaTransferPlan, openDeviceMediaStore, registeredObjects, restoreMedia, verifyMedia, verifyMediaUses,
	type LibraryMediaUse, type MediaFileJson, type MediaObjectJson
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
	registeredObjects,
	/** 복원 대상 저장소의 기기 폴더와 보관 커밋에서만 바이트를 얻는다. */
	async restoreRegistered(
		root: string, commonDir: string, objects: readonly { object: MediaObjectJson; bytes: ReadableStream<Uint8Array> | null }[]
	) {
		const device = await openDeviceMediaStore(root, async () => ({ commonDir, branch: null }));
		return restoreMedia(objects, device);
	},
	edit: editLibrary,
	removal: (files: RemovalInput[0], chosen: RemovalInput[1], requests: RemovalInput[2]) => planRemoval(files, chosen, requests, removalPorts),
	missing: (files: MissingInput[0], gone: MissingInput[1], conflicts: MissingInput[2]) => missingUses(files, gone, conflicts, removalPorts),
	folder: readLibraryFolder
};
