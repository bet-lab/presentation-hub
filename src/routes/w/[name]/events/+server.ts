import type { RequestHandler } from './$types';

// 작업 공간의 빌드 알림. 작업 공간을 열지 않는다. 감시하지 않는 이름이면 204 라 브라우저가 다시 붙지 않는다
export const GET: RequestHandler = ({ locals, params }) => locals.hub.workspaceEvents(params.name);
