import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) =>
	locals.hub.capture(null, url.searchParams, 'capture');
