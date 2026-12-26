import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.requests(request, params);
export const PUT = GET;
export const POST = GET;
export const DELETE = GET;
