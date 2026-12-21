import type { LayoutServerLoad } from './$types';

// 라이브 화면의 틀이 쓰는 지금 세대의 값(세대 id, 테마 오류, 장면). 허브 서버가 라이브의 지금 세대에서 읽는다(첫 빌드를 기다린다).
// 페이지 화면이 새 세대 알림에 모든 load 를 다시 돌리면 함께 새로워진다. 덱 목록 화면은 세대 id 를 빌드 알림의 세대와 견준다
export const load: LayoutServerLoad = async ({ locals, url }) => {
	// 장면과 덱 목록을 오갈 때 썸네일이 가리킬 세대를 다시 받는다. 거르개만 바꾸는 이동은 제외한다.
	void url.pathname;
	return { generation: await locals.hub.summary() };
};
