import type { RequestHandler } from './$types';

/** 라이브 한 곳의 검토와 확인. 바뀐 경로는 서버가 직접 읽는다. */
export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.review(request);
export const POST = GET;
