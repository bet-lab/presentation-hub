import type { RequestHandler } from './$types';

/** 직접 올릴 파일의 조각과 취소다. 애셋을 저장할 때까지 어디에도 쓰지 않는다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.assets(request, { ...params, media: true });
export const DELETE = POST;
