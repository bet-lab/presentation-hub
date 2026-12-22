/** 답은 완료한 요청에만 있고, 작업 중인 요청에도 최초 작성 정보를 그대로 둔다. */
import type { RequestId, RequestedAt, RequestText } from './request.values.ts';
import type { RequestTarget } from './target.values.ts';

/** 답을 쓰면서도 바뀌지 않는 요청의 본문과 위치다. */
export class RequestBody {
	declare private readonly nominal: void;
	constructor(readonly id: RequestId, readonly at: RequestedAt, readonly target: RequestTarget, readonly text: RequestText) {}
}

/** 아직 작업을 시작하지 않았다. */
export class OpenRequest {
	declare private readonly nominal: void;
	constructor(readonly body: RequestBody) {}
}

/** 작업은 시작했지만 완료 답은 아직 없다. */
export class DoingRequest {
	declare private readonly nominal: void;
	constructor(readonly body: RequestBody) {}
}

/** 완료할 때는 비어 있지 않은 답을 함께 기록한다. */
export class DoneRequest {
	declare private readonly nominal: void;
	constructor(readonly body: RequestBody, readonly reply: RequestText) {}
}

/** 파일에서 읽거나 파일로 쓸 수 있는 상태 전체다. */
export type RequestRecord = OpenRequest | DoingRequest | DoneRequest;
