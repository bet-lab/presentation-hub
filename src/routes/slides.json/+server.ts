import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 모든 덱의 슬라이드. 슬라이드 화면과 편집기의 「슬라이드 추가」가 받는다. 첫 빌드가 끝날 때까지 기다린다
export const GET: RequestHandler = async ({ locals }) => json(await locals.hub.slides(), { headers: { 'cache-control': 'no-store' } });
