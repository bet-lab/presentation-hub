import type { PageServerLoad } from './$types';

// 칸의 이름을 읽을 장면이다. 실험의 것이 앞서고, 실험에서 지운 장면만 라이브의 것으로 읽는다.
export const load: PageServerLoad = async ({ locals, params }) => {
	const stages = await Promise.all([locals.hub.workspaceEditorStage(params.name), locals.hub.editorStage()]);
	return { metas: stages.map((stage) => stage?.generation.sceneMetas) };
};
