import type { RequestHandler } from './$types';

/** 덱의 이름은 라이브에서만 바꾼다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, rename: true });
