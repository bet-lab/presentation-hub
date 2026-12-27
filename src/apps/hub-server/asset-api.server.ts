/** 추출과 편집기의 파일 놓기가 같은 원본·파생본 정책을 쓴다. */
import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import {
	ENCODING, mediaTransferPlan, mediaTypeOf, openDeviceMediaStore, prepareEditorMedia, type ReadCheckout, type ReferenceMediaInput
} from '../../slices/media/index.server.ts';
import { assetMedia, assetUsage, extractAsset, readAssetRequest, readUploadRequest, uploadAsset } from '../../slices/references/index.server.ts';

export const assetApi = (hubRoot: string, readCheckout: ReadCheckout) => ({
	parse: readAssetRequest,
	extract: extractAsset,
	parseUpload: readUploadRequest,
	upload: uploadAsset,
	type: mediaTypeOf,
	usage: assetUsage,
	media: assetMedia,
	hashes: committedDeckHashes,
	objects: mediaTransferPlan,
	open: (root: string, commonDir: string) => openDeviceMediaStore(root, async () => ({ commonDir, branch: null })),
	prepare: (contentDir: string, commonDir: string, inputs: readonly ReferenceMediaInput[]) =>
		prepareEditorMedia({ contentDir, commonDir, hubRoot, inputs, encoding: ENCODING }, { readCheckout, report: () => {} })
});
