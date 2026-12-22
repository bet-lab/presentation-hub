import { noStoreOnError } from '../../../../../../../platform/cache-control.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, request, setHeaders }) =>
	noStoreOnError(locals.hub.workspaceThumbnail(params.name, request, { deck: null, stop: params.stop }), setHeaders);
