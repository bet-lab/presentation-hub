import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => ({ stage: await locals.hub.workspaceStage(params.name) });
