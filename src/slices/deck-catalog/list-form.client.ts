// 고른 목록의 꼴을 쿠키에 적는다. 서버가 다음 요청에서 이 쿠키를 읽어 첫 그림부터 그 꼴로 그린다.
import { FORM_COOKIE, ListForm } from './list-view.values.ts';

const ONE_YEAR = 60 * 60 * 24 * 365;
let picked: ListForm | null = null;

/** 이 탭에서 고른 꼴이 있으면 그것이고, 없으면 페이지를 받을 때의 쿠키다 */
export const preferredForm = (cookie: string | undefined): ListForm => picked ?? ListForm.of(cookie ?? null);

export function rememberForm(form: ListForm): void {
	picked = form;
	document.cookie = `${FORM_COOKIE}=${form.name}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
}
