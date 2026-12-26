import type { RequestHandler } from './$types';

/** 이름 바꾸기, 지우기, 지운 커밋을 지목한 되돌리기 */
export const PUT: RequestHandler = ({ request, params, locals }) => locals.hub.writes.finals.change(request, params);
export const DELETE = PUT;
export const POST = PUT;
