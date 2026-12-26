import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => ({
	screen: await locals.hub.editorStage(),
	missing: await locals.hub.lacksDeck(params.id)
});
