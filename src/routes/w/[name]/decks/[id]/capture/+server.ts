import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, url }) =>
	locals.hub.workspaceCapture(params.name, params.id, url.searchParams.getAll('theme'));
