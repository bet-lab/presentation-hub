import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, request }) =>
	locals.hub.workspaceThumbnail(params.name, request, { scene: params.id });
