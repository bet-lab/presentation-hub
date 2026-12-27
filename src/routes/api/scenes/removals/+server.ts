import type { RequestHandler } from './$types';

/** 고른 장면을 한 번에 지우고, 그 커밋을 지목해 되돌린다. */
export const POST: RequestHandler = ({ request, locals }) => locals.hub.writes.scenes.change(request);
