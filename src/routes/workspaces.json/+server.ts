import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 작업 공간 목록. 머리줄의 작업 공간 메뉴가 열 때마다 받는다. 기기의 경로가 없고, 작업 공간을 열지 않는다. 읽지 못했으면 503 이다
export const GET: RequestHandler = async ({ locals }) => json(await locals.hub.workspaces());
