import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 덱 목록. 명령 팔레트가 열릴 때 받는다. 첫 빌드가 끝날 때까지 기다린다
export const GET: RequestHandler = async ({ locals }) => json(await locals.hub.decks(), { headers: { 'cache-control': 'no-store' } });
