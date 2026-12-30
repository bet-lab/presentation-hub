import type { RequestHandler } from './$types';

/** 라이브에서 지운 덱. /api/decks 아래에 두면 같은 이름의 덱을 가린다 */
export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.removedDecks(request, {});
