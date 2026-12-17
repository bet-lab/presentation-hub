import type { RequestHandler } from './$types';

// 덱 카드의 문서. 덱 목록의 카드가 iframe 으로 띄운다. 덱 id 꼴을 보고 404·503 을 가르는 일은 허브 서버가 부르는 stage-build 의
// cardDocument 가 한다
export const GET: RequestHandler = ({ locals, params }) => locals.hub.card(params.id);
