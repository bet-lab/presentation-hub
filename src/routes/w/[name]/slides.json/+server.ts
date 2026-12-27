import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 작업 공간의 모든 덱의 슬라이드. 작업 공간을 열고(없으면 404) 첫 빌드를 기다린다
export const GET: RequestHandler = async ({ locals, params }) =>
	json(await locals.hub.workspaceSlides(params.name), { headers: { 'cache-control': 'no-store' } });
