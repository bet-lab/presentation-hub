import { readShellSettings, SIDEBAR_OPEN_COOKIE, SIDEBAR_WIDTH_COOKIE } from '../../slices/hub-shell/index.server.ts';
import type { LayoutServerLoad } from './$types';

// 허브 틀의 값. 사이드바의 펼침과 너비의 쿠키 글을 그대로 넘겨, 서버가 첫 그림부터 기억한 대로 그린다.
// 지금 세대의 id, 테마 오류, 장면은 허브 서버가 지금 세대에서 읽는다(첫 빌드를 기다린다). 페이지 화면이 새 세대 알림에
// 모든 load 를 다시 돌리면 함께 새로워진다. 덱 목록 화면은 세대 id 를 빌드 알림의 세대와 견준다
export const load: LayoutServerLoad = async ({ cookies, locals }) => ({
	settings: readShellSettings(cookies.get(SIDEBAR_OPEN_COOKIE), cookies.get(SIDEBAR_WIDTH_COOKIE)),
	generation: await locals.hub.summary()
});
