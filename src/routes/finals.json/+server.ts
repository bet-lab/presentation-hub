import type { RequestHandler } from './$types';

/** 보관한 최종본의 목록. 새것이 먼저다 */
export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.finals.list(request);
