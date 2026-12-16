import { readShellSettings, SIDEBAR_OPEN_COOKIE, SIDEBAR_WIDTH_COOKIE } from '../../slices/hub-shell/index.server.ts';
import type { LayoutServerLoad } from './$types';

// 허브 틀의 설정. 사이드바의 펼침과 너비의 쿠키 글을 그대로 넘겨, 서버가 첫 그림부터 기억한 대로 그린다
export const load: LayoutServerLoad = ({ cookies }) => ({
	settings: readShellSettings(cookies.get(SIDEBAR_OPEN_COOKIE), cookies.get(SIDEBAR_WIDTH_COOKIE))
});
