import type { RequestHandler } from './$types';

/** 승인하지 않고 돌려보내는 글을 그 실험의 요청으로 남긴다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.returnChanges(request, params);
