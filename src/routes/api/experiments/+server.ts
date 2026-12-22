import type { RequestHandler } from './$types';

/** 허브 화면의 실험 관리. 같은 기기 명령은 별도 경로에서 받는다. */
export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.browserExperiments(request);
export const POST = GET;
