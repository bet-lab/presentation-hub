// 허브의 페이지 목록. 사이드바, 머리줄의 제목, 명령 팔레트, 단축키 표가 이 한 파일을 읽는다(허브 화면 계획 6.1절).
// 화면이 있는 페이지만 올린다. 주소는 화면 파일이 경로 이름을 resolve() 에 넣어 짓고, 지금 페이지는 page.route.id 로 가린다.
// 페이지의 아이콘은 화면 파일이 페이지 id 로 잇는다.

/** 페이지 id. 사이드바의 아이콘과 페이지별 단축키 표가 이 이름으로 잇는다 */
export class PageId {
	declare private readonly nominal: void;
	private constructor(readonly name: 'decks' | 'scenes') {}

	static readonly DECKS = new PageId('decks');
	static readonly SCENES = new PageId('scenes');
}

/** 페이지의 경로 이름(SvelteKit 의 route id). 화면 파일이 이것을 resolve() 에 넣어 링크를 짓는다 */
export class PageRoute {
	declare private readonly nominal: void;
	private constructor(readonly id: '/(hub)/(live)/decks' | '/(hub)/(live)/scenes') {}

	static readonly DECKS = new PageRoute('/(hub)/(live)/decks');
	static readonly SCENES = new PageRoute('/(hub)/(live)/scenes');

	/** 지금 경로 이름이 이 페이지이거나 그 아래인지. 경로 이름이 없으면(맞는 라우트가 없는 오류 화면) 아니다 */
	holds(routeId: string | null): boolean {
		return routeId === this.id || (routeId ?? '').startsWith(`${this.id}/`);
	}
}

/** 페이지 하나 */
export class HubPage {
	declare private readonly nominal: void;
	constructor(
		readonly id: PageId,
		readonly label: string,
		readonly route: PageRoute
	) {}
}

export const DECKS = new HubPage(PageId.DECKS, '덱', PageRoute.DECKS);
export const SCENES = new HubPage(PageId.SCENES, '장면', PageRoute.SCENES);

export const PAGES: readonly HubPage[] = [DECKS, SCENES];

/** 경로 이름이 가리키는 페이지. 목록에 없으면 null 이다 */
export const pageAt = (routeId: string | null): HubPage | null => PAGES.find((page) => page.route.holds(routeId)) ?? null;
