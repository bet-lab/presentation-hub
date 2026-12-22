import { liveLayout } from '../../../slices/hub-shell/index.server.ts';
import type { LayoutServerLoad } from './$types';

// 페이지가 달라지면 세대를 새로 받는다. 거르기와 항목 선택은 같은 페이지에 머문다.
export const load: LayoutServerLoad = ({ locals, route, url, isDataRequest }) => {
	void url.pathname;
	return liveLayout(route.id, () => locals.hub.summary(), isDataRequest);
};
