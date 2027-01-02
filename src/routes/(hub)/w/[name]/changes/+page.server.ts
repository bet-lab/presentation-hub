import type { PageServerLoad } from './$types';

/** 양쪽의 칸 이름과 가리킬 그림을 각자 같은 세대로 연다. */
export const load: PageServerLoad = async ({ depends, locals, params }) => {
	depends('hub:review-stage');
	const stages = await Promise.all([locals.hub.workspaceEditorStage(params.name), locals.hub.editorStage()]);
	return { generations: { next: stages[0].screen?.generation, now: stages[1].screen?.generation } };
};
