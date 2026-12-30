/** 화면과 서버가 공유하는 요청 파일과 참조 글의 JSON 경계다. */
export {
	checkReference, formatReference, parseReference, type ReferenceCatalogJson, type ReferenceTargetJson,
	checkRequestTarget, formatRequest, parseRequestPath, readRequest, requestPath, validateRequest,
	type RequestCatalogJson, type RequestIssueJson, type RequestJson, type RequestLocationJson,
	type RequestResult, type RequestScopeJson, type RequestTargetJson
} from './request.wire.ts';
export type { RequestTargetPorts } from './ports.ts';
export {
	createRequestClient, type RequestClient, type RequestClientOptions, type RequestState, type RequestRow,
	type RequestDraft, type RequestChange, type RequestOutcome
} from './request.client.ts';
export { watchReplies } from './replies.svelte.ts';
export { default as ReferenceRequests } from './ReferenceRequests.svelte';
export { default as RequestList } from './RequestList.svelte';
export { default as SceneRequest } from './SceneRequest.svelte';
export { default as PinComposer } from './PinComposer.svelte';
export { default as ChangedFiles } from './ChangedFiles.svelte';
export { default as PicturePicker } from './PicturePicker.svelte';
export { pointLabel, marksInText, nextMarkNumber } from './point-label.client.ts';
export { markName } from './object.values.ts';
export type { MarkJson } from './request.wire.ts';
