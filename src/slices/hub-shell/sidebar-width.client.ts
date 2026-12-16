// 사이드바의 너비를 쿠키에 적는다. 서버가 다음 요청에서 이 쿠키를 읽어 첫 그림부터 그 너비로 그린다.
import { SIDEBAR_WIDTH_COOKIE, type SidebarWidth } from './sidebar-width.values.ts';

const ONE_YEAR = 60 * 60 * 24 * 365;

/** 너비를 사이트 전체의 쿠키에 적는다. doc 은 쿠키를 적을 문서다(시험은 대역을 준다) */
export function rememberSidebarWidth(width: SidebarWidth, doc: { cookie: string } = document): void {
	doc.cookie = `${SIDEBAR_WIDTH_COOKIE}=${width.px}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
}
