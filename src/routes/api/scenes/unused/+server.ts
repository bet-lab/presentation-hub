import type { RequestHandler } from './$types';

/** 라이브의 어디에서도 쓰지 않는 장면 */
export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.scenes.list(request);
