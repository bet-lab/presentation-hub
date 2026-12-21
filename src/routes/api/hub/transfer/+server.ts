import type { RequestHandler } from './$types';

/** 같은 기기의 CLI 명령만 허용한다. */
export const POST: RequestHandler = ({ request, locals }) => locals.hub.writes.transfer(request);
