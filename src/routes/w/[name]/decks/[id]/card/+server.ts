import type { RequestHandler } from './$types';

// 작업 공간의 발표자 보기가 지금 화면과 다음 화면을 iframe으로 연다. 작업 공간이 없으면 404이고 나머지는 라이브와 같다.
export const GET: RequestHandler = ({ locals, params, url }) => locals.hub.workspaceCard(params.name, params.id, url.searchParams.get('copy'));
