import { expect, it } from 'vitest';
import { droppedByBrowser, failedCaptureStop } from './capture-browser.server.ts';

const request = (method: string, type: string, errorText: string, answered: boolean) => ({
	method: () => method, resourceType: () => type, failure: () => ({ errorText }), existingResponse: () => answered ? {} : null
});

it.each([
	// 색인이 파일 끝에 있는 영상을 열 때
	['영상을 앞에서부터 받던 요청을 끊은 것', 'GET', 'media', 'net::ERR_ABORTED', true, true],
	// Chrome 138 은 답을 받은 HEAD 도 끊겼다고 알린다
	['크기만 묻는 요청을 답을 받은 뒤 끊은 것', 'HEAD', 'fetch', 'net::ERR_ABORTED', true, true],
	['크기만 묻는 요청을 답을 받기 전에 끊은 것', 'HEAD', 'fetch', 'net::ERR_ABORTED', false, false],
	['본문을 받던 요청이 끊긴 것', 'GET', 'fetch', 'net::ERR_ABORTED', true, false],
	['그림을 받던 요청이 끊긴 것', 'GET', 'image', 'net::ERR_ABORTED', true, false],
	['크기를 묻지 못한 것', 'HEAD', 'fetch', 'net::ERR_CONNECTION_REFUSED', false, false],
	['영상을 받지 못한 것', 'GET', 'media', 'net::ERR_CONNECTION_RESET', false, false]
])('%s 가운데 브라우저가 스스로 끊은 요청만 가린다 (%s %s %s)', (_what, method, type, errorText, answered, dropped) => {
	expect(droppedByBrowser(request(method, type, errorText, answered))).toBe(dropped);
});

it.each([
	[0, 'middle', 1], [4, 'middle', 3], [2, 'middle', 2], [2, 'missing', 2], [2, undefined, 2]
] as const)('촬영 자리 %i에서 구간 %s의 실패를 그린 자리에 돌린다', (at, segmentId, expected) => {
	expect(failedCaptureStop(['a', 'middle', 'middle', 'middle', 'b'], at, segmentId)).toBe(expected);
});
