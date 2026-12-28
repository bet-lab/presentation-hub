import type { RequestHandler } from './$types';

/** 고른 애셋을 그 실험에서 한 번에 지우고, 그 커밋을 지목해 되돌린다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.assetRemovals(request, params);

/** 답을 받지 못한 화면이 번호로 묻는다. 그 삭제를 마쳤으면 커밋을 알려 준다. */
export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.assetRemovals(request, params);
