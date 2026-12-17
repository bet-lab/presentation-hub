import type { PageServerLoad } from './$types';

// 작업 공간의 덱 목록 화면의 값. 카드가 한 번에 띄우는 플레이어의 한도는 허브 설정에서 온다
export const load: PageServerLoad = ({ locals, params }) => locals.hub.workspaceDeckScreen(params.name);
