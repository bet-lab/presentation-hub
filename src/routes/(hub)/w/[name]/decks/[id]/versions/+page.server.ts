import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => locals.hub.workspaceEditorStage(params.name);
