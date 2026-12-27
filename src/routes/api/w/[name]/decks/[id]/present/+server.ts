import type { RequestHandler } from './$types';

/** 저장하지 않은 덱을 발표하려고 적어 두는 요청도 덱 저장과 같은 작업 공간으로 보낸다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, present: true });
