/** 같은 기기의 CLI가 요청을 받아 제안만 남긴다. */
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ request, locals }) => locals.hub.writes.noteCommand(request);
