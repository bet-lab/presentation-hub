import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ locals, params, request }) =>
	locals.hub.exportDeck(request, params.id, params.name);
