import type { RequestHandler } from './$types';

/** 저장하지 않고 발표할 덱의 파일 조각과 취소를 덱 저장과 같은 작업 공간으로 보낸다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, media: true, present: true });
export const DELETE = POST;
