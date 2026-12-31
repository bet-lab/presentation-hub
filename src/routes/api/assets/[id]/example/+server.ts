import type { RequestHandler } from './$types';

/** 같은 이름의 예제를 출처, 이용 조건과 함께 내 자료로 가져온다. */
export const POST: RequestHandler = ({ request, params, locals }) => locals.hub.writes.assets(request, { ...params, example: true });
