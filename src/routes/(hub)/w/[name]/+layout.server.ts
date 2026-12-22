import { workspaceLayout } from '../../../../slices/hub-shell/index.server.ts';
import type { LayoutServerLoad } from './$types';

// 참고도 작업 공간을 연 뒤에만 틀을 내보낸다. 페이지가 달라지면 세대를 새로 받는다.
export const load: LayoutServerLoad = ({ locals, params, route, url }) => {
	void url.pathname;
	const name = params.name;
	return workspaceLayout(route.id, () => locals.hub.workspaceHome(name), () => locals.hub.workspaceShell(name));
};
