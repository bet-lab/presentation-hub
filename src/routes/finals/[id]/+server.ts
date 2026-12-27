import type { RequestHandler } from './$types';

/** 보관한 HTML. 발표자 보기의 창과 그 안의 두 화면도 이 주소를 읽는다. ?download 를 붙이면 파일로 받고, &notes=off 면 발표자 노트를 뺀다 */
export const GET: RequestHandler = ({ request, params, locals }) => locals.hub.writes.finals.open(request, params);
