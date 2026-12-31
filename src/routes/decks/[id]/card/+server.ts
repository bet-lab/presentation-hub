import type { RequestHandler } from './$types';

// 지금·다음 화면이 발표자 문서와 같은 판을 열도록 input의 중복까지 서버에 넘긴다.
export const GET: RequestHandler = ({ locals, params, url }) => locals.hub.card(params.id, url.searchParams.getAll('input'), url.searchParams.get('copy'), url.searchParams);
