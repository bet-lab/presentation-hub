// 사이드바의 펼침(허브 화면 계획 6.1절). 덱 편집 화면은 슬라이드에 자리를 주려고 접은 채로 열고, 거기서 펼친 것은 따로 기억한다.
// 다른 화면의 펼침은 그대로 두어, 편집 화면을 나가면 그 화면에서 쓰던 폭으로 돌아온다.
import type { ShellSettingsJson } from './shell-settings.wire.ts';
import { rememberSidebarOpen } from './sidebar-width.client.ts';

/** editing 은 지금 화면이 덱 편집 화면인지, doc 은 쿠키를 적을 문서다(시험은 대역을 준다) */
export function createSidebarOpen(settings: Pick<ShellSettingsJson, 'open' | 'editOpen'>, editing: () => boolean, doc?: { cookie: string }) {
	let open = $state(settings.open);
	let editOpen = $state(settings.editOpen);
	return {
		get current(): boolean {
			return editing() ? editOpen : open;
		},
		set current(next: boolean) {
			if (!editing()) {
				open = next;
				return;
			}
			editOpen = next;
			// 사이드바 부품은 어느 화면에서 바꾸든 같은 쿠키에 적는다. 부품이 적은 뒤에 다른 화면의 값을 되돌려 놓는다
			queueMicrotask(() => rememberSidebarOpen({ open, editOpen }, doc));
		}
	};
}
