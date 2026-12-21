import type { LayoutServerLoad } from './$types';

// 작업 공간 화면의 틀이 쓰는 값. 허브 서버가 그 작업 공간을 열고(없으면 404) 그 작업 공간의 지금 세대에서 읽는다(첫 빌드를 기다린다).
// 이름은 주소의 글이 아니라 허브 서버가 연 작업 공간의 이름이다
export const load: LayoutServerLoad = ({ locals, params, url }) => {
	// 같은 작업 공간 안에서도 장면과 덱 목록을 오갈 때 작업 공간과 그림의 세대를 다시 확인한다.
	void url.pathname;
	return locals.hub.workspaceShell(params.name);
};
