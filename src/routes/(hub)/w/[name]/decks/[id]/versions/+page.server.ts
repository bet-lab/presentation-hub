import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => ({ screen: await locals.hub.workspaceEditorStage(params.name) });
