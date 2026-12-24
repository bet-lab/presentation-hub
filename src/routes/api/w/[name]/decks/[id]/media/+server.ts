import type { RequestHandler } from './$types';

/** 파일 조각·취소와 붙여 넣기 전의 확인은 덱 저장과 같은 작업 공간으로 보낸다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, media: true });
export const DELETE = POST;
export const GET = POST;
