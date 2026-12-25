import type { RequestHandler } from './$types';

/** 두 덱을 커밋 하나로 바꾸는 요청도 덱 저장과 같은 작업 공간으로 보낸다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, move: true });
