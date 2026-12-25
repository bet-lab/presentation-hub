import type { RequestHandler } from './$types';

/** 이 실험을 라이브에 합치면 달라질 것. 합치기는 /api/experiments가 받는다. */
export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.changes(request, params);
