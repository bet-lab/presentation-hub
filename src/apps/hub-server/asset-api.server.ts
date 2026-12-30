/** 추출과 편집기의 파일 놓기가 같은 원본·파생본 정책을 쓴다. */
import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import {
	ENCODING, mediaTransferPlan, mediaTypeOf, openDeviceMediaStore, prepareEditorMedia, readExampleMedia, realExamplePath, type ReadCheckout, type ReferenceMediaInput
} from '../../slices/media/index.server.ts';
import { adoptExample, assetMedia, extractAsset, readAssetRequest, readUploadRequest, uploadAsset } from '../../slices/references/index.server.ts';
import { readLibraryFolder } from '../library.server.ts';

export const assetApi = (hubRoot: string, readCheckout: ReadCheckout) => ({
	parse: readAssetRequest,
	extract: extractAsset,
	parseUpload: readUploadRequest,
	upload: uploadAsset,
	type: mediaTypeOf,
	examples: () => realExamplePath(hubRoot),
	adopt: (root: string, id: string, ports: Parameters<typeof adoptExample>[3]) => adoptExample(root, id, {
		root: () => realExamplePath(hubRoot),
		files: readLibraryFolder,
		media: (ref) => readExampleMedia(hubRoot, ref)
	}, ports),
	media: assetMedia,
	hashes: committedDeckHashes,
	objects: mediaTransferPlan,
	open: (root: string, commonDir: string) => openDeviceMediaStore(root, async () => ({ commonDir, branch: null })),
	prepare: (contentDir: string, commonDir: string, inputs: readonly ReferenceMediaInput[]) =>
		prepareEditorMedia({ contentDir, commonDir, hubRoot, inputs, encoding: ENCODING }, { readCheckout, report: () => {} })
});
