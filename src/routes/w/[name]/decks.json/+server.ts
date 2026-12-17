import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 작업 공간의 덱 목록. 그 작업 공간의 덱 목록 화면과 명령 팔레트가 받는다. 작업 공간을 열고(없으면 404) 첫 빌드를 기다린다
export const GET: RequestHandler = async ({ locals, params }) => json(await locals.hub.workspaceDecks(params.name));
