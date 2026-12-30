import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { RequestHandler } from './$types';

// 발표자 보기. 덱 id 꼴을 보고 404·503 을 가르는 일은 허브 서버가 부르는 stage-build 의 presenterDocument 가 한다
export const GET: RequestHandler = ({ locals, params, url, request }) =>
	locals.hub.presenter(params.id, url.searchParams, request.method === 'HEAD',
		(id) => redirect(307, resolve('/decks/[id]/presenter', { id }) + url.search));
