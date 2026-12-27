import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { RequestHandler } from './$types';

// 발표 화면. 덱 id 꼴을 보고 404·503 을 가르는 일은 허브 서버가 부르는 stage-build 의 presentDocument 가 한다
export const GET: RequestHandler = ({ locals, params, url }) =>
	locals.hub.present(params.id, url.searchParams.get('copy'),
		(id) => redirect(307, resolve('/decks/[id]/present', { id }) + url.search));
