/** 화면과 서버가 공유하는 요청 파일과 참조 글의 JSON 경계다. */
export {
	checkReference, formatReference, parseReference, type ReferenceCatalogJson, type ReferenceTargetJson,
	checkRequestTarget, formatRequest, parseRequestPath, readRequest, requestPath, validateRequest,
	type RequestCatalogJson, type RequestIssueJson, type RequestJson, type RequestLocationJson,
	type RequestResult, type RequestScopeJson, type RequestTargetJson
} from './request.wire.ts';
export type { RequestTargetPorts } from './ports.ts';
