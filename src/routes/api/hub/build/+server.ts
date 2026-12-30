import { hubBuild } from '../../../../slices/hub-shell/index.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => hubBuild();
