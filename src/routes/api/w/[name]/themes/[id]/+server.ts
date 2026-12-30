import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.themes(request, params);
export const PUT = GET;
export const DELETE = GET;
export const POST = GET;
