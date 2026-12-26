import { expect, it } from 'vitest';
import { droppedByBrowser } from './capture-browser.server.ts';

const request = (method: string, type: string, errorText: string) => ({
	method: () => method, resourceType: () => type, failure: () => ({ errorText })
});

it.each([
	// 색인이 파일 끝에 있는 영상을 열 때
	['영상을 앞에서부터 받던 요청을 끊은 것', 'GET', 'media', 'net::ERR_ABORTED', true],
	// Chrome 138 은 답을 받은 HEAD 도 끊겼다고 알린다
	['크기만 묻는 요청을 답을 받은 뒤 끊은 것', 'HEAD', 'fetch', 'net::ERR_ABORTED', true],
	['본문을 받던 요청이 끊긴 것', 'GET', 'fetch', 'net::ERR_ABORTED', false],
	['그림을 받던 요청이 끊긴 것', 'GET', 'image', 'net::ERR_ABORTED', false],
	['크기를 묻지 못한 것', 'HEAD', 'fetch', 'net::ERR_CONNECTION_REFUSED', false],
	['영상을 받지 못한 것', 'GET', 'media', 'net::ERR_CONNECTION_RESET', false]
])('%s 가운데 브라우저가 스스로 끊은 요청만 가린다 (%s %s %s)', (_what, method, type, errorText, dropped) => {
	expect(droppedByBrowser(request(method, type, errorText))).toBe(dropped);
});
