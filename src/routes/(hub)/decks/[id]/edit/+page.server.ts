import { error } from '@sveltejs/kit';
import { editorView, mediaShasOf } from '../../../screens/editor-view.ts';
import type { PageServerLoad } from './$types';

// 편집기가 그릴 덱. 읽지 못하는 덱과 펴지 못하는 덱에는 편집기를 열지 않는다
export const load: PageServerLoad = async ({ locals, params }) => {
	const { opened, scenes } = await locals.hub.deck(params.id);
	if (!opened.ok) error(404, 'Not Found');
	const mediaTypes = new Map<string, string>();
	for (const sha of mediaShasOf(opened.deck)) {
		const type = await locals.hub.mediaType(sha);
		if (type !== null) mediaTypes.set(sha, type);
	}
	const view = editorView(opened.deck, scenes, mediaTypes);
	if (view === null) error(404, 'Not Found');
	return { view };
};
