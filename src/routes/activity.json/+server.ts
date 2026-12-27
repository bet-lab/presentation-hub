import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 허브를 지금 쓰는 사람이 있는지. 자동 갱신이 다시 띄워도 되는 때를 고르며 묻는다. 이 물음은 쓰는 것으로 세지 않는다
export const GET: RequestHandler = ({ locals }) => json(locals.activity.report(), { headers: { 'cache-control': 'no-store' } });
