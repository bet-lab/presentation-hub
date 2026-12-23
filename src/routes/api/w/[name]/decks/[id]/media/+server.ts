import type { RequestHandler } from './$types';

/** 파일 조각과 취소는 덱 저장과 같은 작업 공간으로 보낸다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, media: true });
export const DELETE = POST;
