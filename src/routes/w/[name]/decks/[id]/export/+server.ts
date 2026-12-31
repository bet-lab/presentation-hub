import type { RequestHandler } from './$types';

// 실험의 덱은 구워 두지 않아 세 형식을 모두 요청할 때 만든다. PDF 는 라이브와 같은 본문이고, HTML 과 ZIP 은 {"format":"html","notes":true} 꼴이다
export const POST: RequestHandler = ({ locals, params, request }) =>
	locals.hub.exportDeck(request, params.id, params.name);

export const GET = POST;
