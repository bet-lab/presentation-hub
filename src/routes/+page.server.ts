import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// 허브의 첫 화면은 덱 목록이다
export const load: PageServerLoad = () => redirect(307, '/decks/');
