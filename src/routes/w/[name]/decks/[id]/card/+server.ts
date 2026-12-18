import type { RequestHandler } from './$types';

// 작업 공간의 덱 카드의 문서. 그 작업 공간의 덱 목록의 카드가 iframe 으로 띄운다. 작업 공간이 없으면 404 다.
// 덱 id 꼴을 보고 404·503 을 가르는 일은 라이브의 카드 문서와 같다
export const GET: RequestHandler = ({ locals, params }) => locals.hub.workspaceCard(params.name, params.id);
