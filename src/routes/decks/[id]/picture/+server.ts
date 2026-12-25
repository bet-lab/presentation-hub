import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, request }) => locals.hub.picture(request, params.id);
