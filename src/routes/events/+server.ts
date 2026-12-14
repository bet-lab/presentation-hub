import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => locals.hub.events();
