/** 쓰기 전에 읽는 HTTP 입력과 응답. 파일이나 Git의 오류 글을 외부에 싣지 않는다. */
import { createHash } from 'node:crypto';

/** 파일에는 HEAD나 디코딩한 글 대신 커밋에서 꺼낸 원문 그대로를 쓴다. */
export function fileTag(bytes: Uint8Array): string {
	return '"' + createHash('sha256').update(bytes).digest('hex') + '"';
}

/** 같은 주소에서도 작업 트리가 달라진다. 중간 캐시와 브라우저 모두 저장하지 않는다. */
export function responseHeaders(tag?: string): Headers {
	const headers = new Headers({
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store',
		'x-content-type-options': 'nosniff',
		'cross-origin-resource-policy': 'same-origin'
	});
	if (tag) headers.set('etag', tag);
	return headers;
}

/** HTTP 실패를 안정된 상태 코드와 사용자에게 보여 줄 글로만 내보낸다. */
export function refused(status: number, message: string): Response {
	return Response.json({ message }, { status, headers: responseHeaders() });
}

/** 요청 중 다른 판이 된 경우에는 새 확인을 받아야 한다. */
export const stale = () => refused(412, '내용이 바뀌었습니다. 최신 내용을 다시 확인해 주세요.');

/** 후보가 거절됐지만 같은 판에서 검토를 계속할 수 있다. */
export const invalid = () => refused(422, '빠지거나 맞지 않는 값이 있습니다. 방금 고친 내용과 넣은 파일을 확인하세요.');

/** 까닭을 모르는 검사 중단이다. */
export const CHECK_UNFINISHED = '검사를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.';

/**
 * 검사를 끝내지 못해 브랜치를 옮기지 않았다. 바뀐 것이 없는 확실한 거절이라 5xx로 답하지 않고, 내용이 잘못됐다는 422와도 나눈다.
 * reason은 검사를 끝내지 못한 까닭이다. 무엇을 하던 중인지 아는 화면은 message 대신 이것으로 글을 짓는다.
 */
export const unfinished = (reason: string) => Response.json(
	{ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }, { status: 424, headers: responseHeaders() }
);

/** ref 이동 뒤 장애도 여기로 온다. 재시도가 안전하다고 단정하지 않는다. */
export const uncertain = () => refused(503, '저장 결과를 확인할 수 없습니다. 현재 상태를 다시 확인해 주세요.');

/** 잘못된 바이트를 대체 문자로 바꾸어 검증하거나 저장하지 않는다. */
export function decode(bytes: Uint8Array): string | null {
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		return null;
	}
}

/** Content-Length가 없거나 실제보다 작더라도 한도가 넘는 순간 읽기를 끊는다. */
export async function limitedBody(request: Request, limit: number): Promise<Uint8Array | Response> {
	const tooLarge = () => refused(413, '요청 본문이 너무 큽니다.');
	if (Number(request.headers.get('content-length')) > limit) return tooLarge();
	if (!request.body) return refused(400, '요청 본문이 없습니다.');
	const reader = request.body.getReader();
	const bytes = new Uint8Array(limit);
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return bytes.subarray(0, size);
			if (size + value.length > limit) {
				void reader.cancel().catch(() => undefined);
				return tooLarge();
			}
			bytes.set(value, size);
			size += value.length;
		}
	} catch {
		return refused(400, '요청 본문을 읽지 못했습니다.');
	} finally {
		reader.releaseLock();
	}
}

/** 전달 헤더를 신뢰하지 않고 설정과 일치하는 로컬 수신 주소에서만 HTTP를 허용한다. */
export function checkOrigin(request: Request, localOrigin?: string): Response | null {
	const url = new URL(request.url);
	const origin = localOrigin && new URL(localOrigin).host === url.host ? localOrigin : url.origin;
	if (request.headers.get('origin') !== origin) return refused(403, '같은 출처에서만 저장할 수 있습니다.');
	return null;
}

/** 같은 출처에서 전송한 압축되지 않은 JSON만 받는다. */
export function jsonHeaders(request: Request, localOrigin?: string): Response | null {
	const problem = checkOrigin(request, localOrigin);
	if (problem) return problem;
	if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers.get('content-type') ?? '') ||
		request.headers.has('content-encoding')) return refused(415, 'UTF-8 JSON이 필요합니다.');
	return null;
}

/** 파일과 그 파일에 딸린 매체에 같은 단일 태그 조건을 요구한다. */
export function writeTag(request: Request, create = false) {
	const tag = request.headers.get(create ? 'if-none-match' : 'if-match');
	if (tag === null) return refused(428, '먼저 내용을 읽고 확인해 주세요.');
	if (create ? tag !== '*' : !/^"[0-9a-f]{64}"$/.test(tag)) return stale();
	if (request.headers.has(create ? 'if-match' : 'if-none-match')) return stale();
	return tag;
}

/** 전송이 끝난 뒤 쓰기 큐에 들어가도록 본문을 먼저 제한해 읽는다. */
export async function conditionalJson(request: Request, limit: number, localOrigin?: string, create = false) {
	const problem = jsonHeaders(request, localOrigin);
	if (problem) return problem;
	const tag = writeTag(request, create);
	if (tag instanceof Response) return tag;
	const bytes = await limitedBody(request, limit);
	if (bytes instanceof Response) return bytes;
	const text = decode(bytes);
	if (text === null) return refused(400, 'UTF-8이 아닙니다.');
	return { tag, bytes, text };
}
