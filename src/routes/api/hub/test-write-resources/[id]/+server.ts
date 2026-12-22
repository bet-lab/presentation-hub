import type { RequestHandler } from './$types';

/** 서버가 명시적으로 연 시험 자원만 읽고 저장한다. */
export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.testResource(request, params.id);
export const PUT = GET;
