import type { RequestHandler } from './$types';

/** 보관할 때 찍은 첫 자리의 그림. 찍지 못한 최종본에는 없다 */
export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.finals.cover(request, params);
