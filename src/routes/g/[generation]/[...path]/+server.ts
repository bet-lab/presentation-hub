import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params }) => locals.hub.file(params.generation, params.path);
