import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({ screen: await locals.hub.editorStage() });
