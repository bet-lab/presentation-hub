// 사이드바의 너비와 펼침을 쿠키에 적는다. 서버가 다음 요청에서 이 쿠키를 읽어 첫 그림부터 그대로 그린다.
import { SIDEBAR_EDIT_COOKIE, SIDEBAR_OPEN_COOKIE, SIDEBAR_WIDTH_COOKIE, type SidebarWidth } from './sidebar-width.values.ts';

const ONE_YEAR = 60 * 60 * 24 * 365;

/** 너비를 사이트 전체의 쿠키에 적는다. doc 은 쿠키를 적을 문서다(시험은 대역을 준다) */
export function rememberSidebarWidth(width: SidebarWidth, doc: { cookie: string } = document): void {
	doc.cookie = `${SIDEBAR_WIDTH_COOKIE}=${width.px}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
}

/** 펼침을 덱 편집 화면의 것(editOpen)과 다른 화면의 것(open)으로 나눠 적는다 */
export function rememberSidebarOpen(state: { open: boolean; editOpen: boolean }, doc: { cookie: string } = document): void {
	doc.cookie = `${SIDEBAR_OPEN_COOKIE}=${state.open}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
	doc.cookie = `${SIDEBAR_EDIT_COOKIE}=${state.editOpen}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
}
