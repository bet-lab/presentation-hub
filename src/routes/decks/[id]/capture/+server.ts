import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, url }) =>
	locals.hub.capture(params.id, url.searchParams.getAll('theme'));
