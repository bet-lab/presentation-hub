import type { RequestHandler } from './$types';

// 라이브 덱의 PDF. 저장할 때 구워 두지 않아 요청할 때마다 찍는다. 쪽을 가르는 단위를 {"pages":"slide"} 나 {"pages":"stop"} 으로 받는다
export const POST: RequestHandler = ({ locals, params, request }) => locals.hub.pdf(request, params.id);
