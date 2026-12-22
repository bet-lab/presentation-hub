import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, locals }) => locals.hub.writes.library(request, {});
