import type { RequestHandler } from './$types';

/** 같은 기기에서 대상과 보관본을 확인한 명령만 받는다. */
export const POST: RequestHandler = ({ request, locals }) => locals.hub.writes.drop(request);
