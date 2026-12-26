import type { RequestHandler } from './$types';

// 라이브가 구워 둔 HTML 파일. 이름과 판정을 대조하는 일은 stage-build 의 live-bakes 가 한다
export const GET: RequestHandler = ({ locals, params }) => locals.hub.offline(params.id);
