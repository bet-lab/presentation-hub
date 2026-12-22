import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.assets(request, params);
