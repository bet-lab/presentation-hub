import type { RequestHandler } from './$types';

/** 허브가 함께 싣는 예제의 목록. 보고 있는 작업 공간과 상관없이 같고, 아무것도 쓰지 않는다. */
export const GET: RequestHandler = ({ locals }) => locals.hub.writes.examples();
