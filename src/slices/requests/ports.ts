/** 입력 파일은 호출 쪽에서 디코딩한다. 대상 조회에는 JSON 값만 오간다. */
import type { JsonValue } from './object-source.values.ts';
import type { RequestCatalogJson } from './target.values.ts';

/** 목록 조회는 서버가 확인한 공간의 커밋에 묶는다. 읽지 못한 판에 다른 공간의 값을 섞지 않는다. */
export type RequestTargetPorts = {
	readRequestCatalog: (workspace: string | null) => Promise<RequestCatalogJson>;
	/** 목록과 읽기 명령에서만 쓴다. 같은 경로를 복사해 썼을 수도 있으므로 그때의 요청도 함께 대조한다. */
	readOrigins?: (targets: readonly { file: string; segment: string }[]) => Promise<readonly {
		file: string; request: JsonValue; deck: RequestCatalogJson['decks'][number];
		/** 그림을 만든 파일과 구간을 함께 대조했다. 모르면 비운다. */
		samePicture?: boolean; changedCode?: boolean;
	}[]>;
};
