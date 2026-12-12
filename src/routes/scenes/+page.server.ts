import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({ stage: await locals.hub.stage() });
