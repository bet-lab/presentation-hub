import type { RequestHandler } from './$types';

/** 이 실험에서 지운 덱 */
export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.removedDecks(request, params);
