/** 발표자에게만 돌려주는 요청 목록과 변경은 같은 권한 검사를 거친다. */
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.noteRequests(request, params);
export const POST = GET;
