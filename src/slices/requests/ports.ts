/** 입력 파일은 호출 쪽에서 디코딩한다. 대상 조회에는 JSON 값만 오간다. */
import type { RequestCatalogJson } from './target.values.ts';

/** 목록 조회는 서버가 확인한 공간의 커밋에 묶는다. 읽지 못한 판에 다른 공간의 값을 섞지 않는다. */
export type RequestTargetPorts = {
	readRequestCatalog: (workspace: string | null) => Promise<RequestCatalogJson>;
};
