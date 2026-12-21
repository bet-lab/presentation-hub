/** 배선은 같은 판의 목록과 기존 내용 파일 디코더를 제공한다. */
import type { RequestIssueJson } from './request.values.ts';
import type { RequestCatalogJson } from './target.values.ts';

/** UTF-8과 중복 키를 검사한 뒤 요청 파일의 형식을 읽기 전까지의 값이다. */
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** 목록 조회는 서버가 확인한 공간의 커밋에 묶는다. 읽지 못한 판에 다른 공간의 값을 섞지 않는다. */
export type RequestTargetPorts = {
	readRequestCatalog: (workspace: string | null) => Promise<RequestCatalogJson>;
	decodeLibraryJson: (file: string, bytes: Uint8Array) =>
		{ ok: true; value: JsonValue } | { ok: false; issues: RequestIssueJson[] };
};
