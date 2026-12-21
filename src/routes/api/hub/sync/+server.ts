import type { RequestHandler } from './$types';

/** 조회는 원격에 접속하지 않는다. POST는 같은 출처의 수동 동기화다. */
export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.sync(request);
export const POST: RequestHandler = GET;
