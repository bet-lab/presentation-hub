import type { RequestHandler } from './$types';

/** 라이브 덱을 최종본으로 보관한다. 아직 굽는 중이면 202 이고, 화면이 같은 요청을 다시 보낸다 */
export const POST: RequestHandler = ({ request, locals }) => locals.hub.writes.finals.keep(request);
