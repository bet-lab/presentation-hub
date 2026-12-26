// 사이드바의 너비(허브 화면 계획 6.1절). 가장자리의 손잡이를 끌거나 키보드로 바꾸고, 쿠키에 적어 다음에 읽을 때도 같은 너비로 그린다.

/** 사이드바의 너비(px 정수). 범위 200–420px 를 넘지 않는다 */
export class SidebarWidth {
	declare private readonly nominal: void;
	private constructor(readonly px: number) {}

	static readonly MIN = new SidebarWidth(200);
	static readonly MAX = new SidebarWidth(420);
	/** 처음 너비. theme.css 의 밀도 값 --spacing-sidebar(232px)와 같다 */
	static readonly DEFAULT = new SidebarWidth(232);
	/** 키보드의 방향키 한 번에 바꾸는 폭 */
	static readonly STEP = 16;

	/** px 를 범위 안으로 맞춘 너비. 수가 아니면 처음 너비다 */
	static clamped(px: number): SidebarWidth {
		if (Number.isNaN(px)) return SidebarWidth.DEFAULT;
		return new SidebarWidth(Math.min(SidebarWidth.MAX.px, Math.max(SidebarWidth.MIN.px, Math.round(px))));
	}

	wider(): SidebarWidth {
		return SidebarWidth.clamped(this.px + SidebarWidth.STEP);
	}

	narrower(): SidebarWidth {
		return SidebarWidth.clamped(this.px - SidebarWidth.STEP);
	}

	equals(other: SidebarWidth): boolean {
		return this.px === other.px;
	}
}

/** 사이드바 부품(hub-ui 의 sidebar)이 펼침을 적는 쿠키. 그 부품의 constants.ts 와 같은 이름이다 */
export const SIDEBAR_OPEN_COOKIE = 'sidebar_state';
/** 덱 편집 화면에서의 펼침을 적는 쿠키 */
export const SIDEBAR_EDIT_COOKIE = 'sidebar_edit';
/** 사이드바의 너비를 적는 쿠키 */
export const SIDEBAR_WIDTH_COOKIE = 'sidebar_width';
