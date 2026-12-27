import type { RequestHandler } from './$types';

// 작업 공간의 발표 화면. 작업 공간이 없으면 404 다. 덱 id 꼴을 보고 404·503 을 가르는 일은 라이브의 발표 화면과 같다
export const GET: RequestHandler = ({ locals, params, url }) => locals.hub.workspacePresent(params.name, params.id, url.searchParams.get('copy'));
