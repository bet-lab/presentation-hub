// 머리줄의 작업 공간 메뉴가 열릴 때 작업 공간 목록을 받는다.
import { readWorkspaceMenu, type MenuWorkspaceJson } from './workspace-menu.wire.ts';

/**
 * 작업 공간 목록을 받아 읽는다. 답이 실패이거나 JSON 이 아니거나 꼴이 틀리거나 요청이 닿지 못하면 null 이다.
 * 주소는 화면이 resolve() 로 지어 넘기고, fetch 는 브라우저의 것을 넘긴다(시험은 대역을 준다)
 */
export async function loadWorkspaceMenu(o: { url: string; fetch: (input: string) => Promise<Response> }): Promise<MenuWorkspaceJson[] | null> {
	try {
		const response = await o.fetch(o.url);
		if (!response.ok) return null;
		return readWorkspaceMenu(await response.json());
	} catch {
		return null;
	}
}
