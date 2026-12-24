import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.decks(request, { ...params, history: true });
