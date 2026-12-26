import { redirect } from '@sveltejs/kit';
import { firstPage } from '../slices/hub-shell/index.server.ts';
import type { PageServerLoad } from './$types';

// 허브의 첫 화면은 덱 목록이다. 작업 공간에서 편집하던 덱을 ?deck= 로 받으면, 라이브에 그 덱이 있을 때 그 편집기로 보낸다
export const load: PageServerLoad = async ({ url, fetch }) => {
	redirect(307, await firstPage({ url, workspace: null, fetch }));
};
