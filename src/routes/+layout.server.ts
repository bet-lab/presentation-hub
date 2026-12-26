import { readShellSettings, SIDEBAR_EDIT_COOKIE, SIDEBAR_OPEN_COOKIE, SIDEBAR_WIDTH_COOKIE } from '../slices/hub-shell/index.server.ts';
import type { LayoutServerLoad } from './$types';

// 허브 틀의 설정. 사이드바의 펼침과 너비의 쿠키 글을 그대로 넘겨, 서버가 첫 그림부터 기억한 대로 그린다. 없는 주소의 화면도 같은 틀이라 맨 위에서 싣는다.
// 틀이 쓰는 세대(세대 id, 테마 오류, 장면)는 아래 묶음의 레이아웃이 싣는다. 라이브 화면은 라이브의 세대를, 작업 공간 화면은 그 작업 공간의 세대를 싣는다
export const load: LayoutServerLoad = ({ cookies }) => ({
	settings: readShellSettings(cookies.get(SIDEBAR_OPEN_COOKIE), cookies.get(SIDEBAR_WIDTH_COOKIE), cookies.get(SIDEBAR_EDIT_COOKIE))
});
