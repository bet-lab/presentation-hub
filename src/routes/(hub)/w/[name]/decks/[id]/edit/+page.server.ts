import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => ({
	...await locals.hub.workspaceEditorStage(params.name),
	missing: await locals.hub.workspaceLacksDeck(params.name, params.id)
});
