import { redirect } from '@sveltejs/kit';
import { firstPage } from '../../../slices/hub-shell/index.server.ts';
import type { PageServerLoad } from './$types';

// 작업 공간의 첫 화면은 그 작업 공간의 덱 목록이다. 작업 공간을 먼저 열어, 없는 이름이면 보내지 않고 404 다.
// 보내는 주소에는 허브 서버가 연 작업 공간의 이름을 쓴다. 다른 곳에서 편집하던 덱을 ?deck= 로 받으면, 여기에도 있을 때 그 편집기로 보낸다
export const load: PageServerLoad = async ({ locals, params, url, fetch }) => {
	const { name } = await locals.hub.workspaceHome(params.name);
	redirect(307, await firstPage({ url, workspace: name, fetch }));
};
