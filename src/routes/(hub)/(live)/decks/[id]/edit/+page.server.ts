import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => ({
	// 이름을 바꾸기 전에 복사해 둔 주소는 지금 이름으로 돌린다. 보던 자리는 주소의 물음표 뒤에 있다
	missing: await locals.hub.lacksDeck(params.id, (id) => redirect(307, resolve('/(hub)/(live)/decks/[id]/edit', { id }) + url.search)),
	screen: await locals.hub.editorStage()
});
