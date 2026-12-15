import type { PageServerLoad } from './$types';

// 허브 설정이 시험용 페이지를 열지 않았으면 embedTestPage 가 404 를 던진다
export const load: PageServerLoad = async ({ locals, url }) => ({
	page: await locals.hub.embedTestPage(url.searchParams.get('deck'), url.searchParams.get('at'))
});
