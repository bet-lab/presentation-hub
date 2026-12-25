import { noStoreOnError } from '../../../../../../platform/cache-control.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, request, setHeaders }) =>
	noStoreOnError(locals.hub.workspacePicture(params.name, request, params.id), setHeaders);
