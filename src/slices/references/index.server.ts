/** 수집 명령과 캡처를 공개한다. 캡처를 직접 받은 쪽이 dispose로 임시 파일을 정리한다. */
export { referenceMain, type ReferencePorts } from './command.server.ts';
export { collectSite, type SiteCollection, type WebCollectionOptions } from './site.server.ts';
export { collectEffect, type EffectCollection } from './effect.server.ts';
/** CLI는 Svelte가 없는 환경에서 같은 JSON 경계를 쓴다. */
export { changeItem, decodeLibraryJson, readReferences, withMediaUses } from './catalog.client.ts';
export { capture, tilePiece } from './pictures.client.ts';
export { collectCanvas, checkCanvases, serveCanvas } from './canvas.server.ts';
export { planReferenceImport, type ReferenceImportOptions } from './import.server.ts';
export { extractAsset } from './asset.server.ts';
export { uploadAsset } from './asset-upload.server.ts';
export { adoptExample } from './example.server.ts';
export { assetMedia, readAssetRequest, readUploadRequest } from './asset.wire.ts';
export { missingUses, planRemoval } from './removal.server.ts';
export { sceneSources } from './scene-sources.server.ts';
