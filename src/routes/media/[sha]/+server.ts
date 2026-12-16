import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, request }) => locals.hub.media(params.sha, request.headers.get('range'));
