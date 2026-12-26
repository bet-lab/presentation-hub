import { FORM_COOKIE } from '../../../../../slices/deck-catalog/index.server.ts';
import type { PageServerLoad } from './$types';

// 마지막으로 고른 목록의 꼴. 주소에 꼴이 없으면 서버가 첫 그림부터 이 꼴로 그린다
export const load: PageServerLoad = ({ cookies }) => ({ form: cookies.get(FORM_COOKIE) });
