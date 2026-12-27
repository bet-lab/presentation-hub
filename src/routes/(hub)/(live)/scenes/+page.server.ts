import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { PageServerLoad } from './$types';

// 장면끼리 견주는 화면은 장면을 고치는 실험에만 있다. 라이브의 옛 주소로 오면 모든 덱의 슬라이드를 연다
export const load: PageServerLoad = () => redirect(307, resolve('/(hub)/(live)/slides'));
