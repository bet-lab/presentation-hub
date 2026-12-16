import type { LayoutServerLoad } from './$types';

// 허브 틀의 데이터. 덱 목록은 명령 팔레트와 덱 목록 화면이 함께 쓴다. 사이드바의 펼침은 사이드바 부품이 쿠키에 적어 둔 값이다
export const load: LayoutServerLoad = async ({ locals, cookies }) => ({
	decks: await locals.hub.decks(),
	sidebarOpen: cookies.get('sidebar_state') !== 'false'
});
