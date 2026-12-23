import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ request, locals }) => locals.hub.writes.requestReply(request);
