import type { RequestHandler } from './$types';

// 라이브 덱의 PDF. 저장할 때 구워 두지 않아 요청할 때마다 찍는다. 본문은 {"format":"pdf","pages":"slide"} 이고, 장면마다 한 쪽이면 "stop" 이다
export const POST: RequestHandler = ({ locals, params, request }) =>
	locals.hub.exportDeck(request, params.id);

export const GET = POST;
