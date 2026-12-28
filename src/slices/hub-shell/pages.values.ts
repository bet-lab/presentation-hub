// 허브의 페이지 목록. 사이드바, 머리줄의 제목, 명령 팔레트, 단축키 표가 이 한 파일을 읽는다(허브 화면 계획 6.1절).
// 화면이 있는 페이지만 올린다. 주소는 화면 파일이 경로 이름을 resolve() 에 넣어 짓고, 지금 페이지는 page.route.id 로 가린다.
// 페이지마다 경로 이름이 둘이다. 라이브 화면의 것과, 작업 공간(/w/<이름>/) 화면의 것이다. 작업 공간 화면에서는 틀 안의 링크가
// 모두 그 작업 공간 안을 가리킨다. 페이지의 아이콘은 화면 파일이 페이지 id 로 잇는다.

/** 페이지 id. 사이드바의 아이콘과 페이지별 단축키 표가 이 이름으로 잇는다 */
export class PageId {
	declare private readonly nominal: void;
	private constructor(readonly name: 'decks' | 'slides' | 'scenes' | 'themes' | 'library' | 'assets' | 'requests') {}

	static readonly DECKS = new PageId('decks');
	static readonly SLIDES = new PageId('slides');
	static readonly SCENES = new PageId('scenes');
	static readonly LIBRARY = new PageId('library');
	static readonly ASSETS = new PageId('assets');
	static readonly THEMES = new PageId('themes');
	static readonly REQUESTS = new PageId('requests');
}

/** 지금 경로 이름이 route 이거나 그 아래인지 */
const under = (routeId: string, route: string): boolean => routeId === route || routeId.startsWith(`${route}/`);

/** 라이브 화면의 경로 이름(SvelteKit 의 route id). 화면 파일이 이것을 resolve() 에 넣어 링크를 짓는다 */
export class LiveRoute {
	declare private readonly nominal: void;
	private constructor(readonly id: '/(hub)/(live)/decks' | '/(hub)/(live)/slides' | '/(hub)/(live)/themes' | '/(hub)/(live)/library' | '/(hub)/(live)/assets' | '/(hub)/(live)/requests') {}

	static readonly DECKS = new LiveRoute('/(hub)/(live)/decks');
	static readonly SLIDES = new LiveRoute('/(hub)/(live)/slides');
	static readonly LIBRARY = new LiveRoute('/(hub)/(live)/library');
	static readonly ASSETS = new LiveRoute('/(hub)/(live)/assets');
	static readonly THEMES = new LiveRoute('/(hub)/(live)/themes');
	static readonly REQUESTS = new LiveRoute('/(hub)/(live)/requests');
}

/** 작업 공간 화면의 경로 이름. 화면 파일이 이것과 작업 공간의 이름(매개변수 name)을 resolve() 에 넣어 링크를 짓는다 */
export class WorkspaceRoute {
	declare private readonly nominal: void;
	private constructor(readonly id: '/(hub)/w/[name]/decks' | '/(hub)/w/[name]/slides' | '/(hub)/w/[name]/scenes' | '/(hub)/w/[name]/themes' | '/(hub)/w/[name]/library' | '/(hub)/w/[name]/assets' | '/(hub)/w/[name]/requests') {}

	static readonly DECKS = new WorkspaceRoute('/(hub)/w/[name]/decks');
	static readonly SLIDES = new WorkspaceRoute('/(hub)/w/[name]/slides');
	static readonly SCENES = new WorkspaceRoute('/(hub)/w/[name]/scenes');
	static readonly LIBRARY = new WorkspaceRoute('/(hub)/w/[name]/library');
	static readonly ASSETS = new WorkspaceRoute('/(hub)/w/[name]/assets');
	static readonly THEMES = new WorkspaceRoute('/(hub)/w/[name]/themes');
	static readonly REQUESTS = new WorkspaceRoute('/(hub)/w/[name]/requests');
}

/** 페이지의 경로 이름 둘. 라이브 화면의 것과 작업 공간 화면의 것이다. 작업 공간에만 있는 페이지의 live 는 라이브로 건너갈 때 열 화면이다 */
export class PageRoute {
	declare private readonly nominal: void;
	private constructor(
		readonly live: LiveRoute,
		readonly workspace: WorkspaceRoute,
		/** 이 페이지가 있는 경로 이름 */
		private readonly own: readonly (LiveRoute | WorkspaceRoute)[] = [live, workspace]
	) {}

	static readonly DECKS = new PageRoute(LiveRoute.DECKS, WorkspaceRoute.DECKS);
	static readonly SLIDES = new PageRoute(LiveRoute.SLIDES, WorkspaceRoute.SLIDES);
	static readonly SCENES = new PageRoute(LiveRoute.SLIDES, WorkspaceRoute.SCENES, [WorkspaceRoute.SCENES]);
	static readonly LIBRARY = new PageRoute(LiveRoute.LIBRARY, WorkspaceRoute.LIBRARY);
	static readonly ASSETS = new PageRoute(LiveRoute.ASSETS, WorkspaceRoute.ASSETS);
	static readonly THEMES = new PageRoute(LiveRoute.THEMES, WorkspaceRoute.THEMES);
	static readonly REQUESTS = new PageRoute(LiveRoute.REQUESTS, WorkspaceRoute.REQUESTS);

	/** 지금 경로 이름이 이 페이지(라이브나 작업 공간)이거나 그 아래인지. 경로 이름이 없으면(맞는 라우트가 없는 오류 화면) 아니다 */
	holds(routeId: string | null): boolean {
		return routeId !== null && this.own.some(({ id }) => under(routeId, id));
	}

	/** 지금 경로 이름이 바로 이 페이지인지. 덱의 편집 화면이나 최종본처럼 그 아래에 따로 있는 화면은 아니다 */
	is(routeId: string | null): boolean {
		return this.own.some(({ id }) => routeId === id);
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
export const SLIDES = new HubPage(PageId.SLIDES, '슬라이드', PageRoute.SLIDES);
/** 장면(슬라이드를 그리는 코드)끼리 견주는 화면. 장면을 고치는 실험에만 있다. 허브 화면에서 「장면」은 슬라이드가 멈춰 보이는 모습이라 이름을 달리한다 */
export const SCENES = new HubPage(PageId.SCENES, '컴포넌트', PageRoute.SCENES);
export const LIBRARY = new HubPage(PageId.LIBRARY, '참고', PageRoute.LIBRARY);
export const ASSETS = new HubPage(PageId.ASSETS, '애셋', PageRoute.ASSETS);
export const THEMES = new HubPage(PageId.THEMES, '테마', PageRoute.THEMES);
export const REQUESTS = new HubPage(PageId.REQUESTS, '요청', PageRoute.REQUESTS);

export const PAGES: readonly HubPage[] = [DECKS, SLIDES, SCENES, LIBRARY, ASSETS, THEMES, REQUESTS];
const LIVE_PAGES: readonly HubPage[] = PAGES.filter(({ route }) => route.is(route.live.id));

/** 라이브나 작업 공간의 메뉴에 놓을 페이지 */
export const pagesIn = (space: 'live' | 'workspace'): readonly HubPage[] => space === 'live' ? LIVE_PAGES : PAGES;

/** 경로 이름이 가리키는 페이지. 목록에 없으면 null 이다 */
export const pageAt = (routeId: string | null): HubPage | null => PAGES.find((page) => page.route.holds(routeId)) ?? null;

/** 덱 하나의 버전 고르기 화면인지. 편집 화면과 같은 저장과 이력을 쓰지만 하는 일은 버전을 견주고 바꾸는 것뿐이다 */
export const choosingAt = (routeId: string | null): boolean => routeId !== null && DECKS.route.holds(routeId) && routeId.endsWith('/[id]/versions');

/** 덱 하나의 편집 화면인지 */
export const editingAt = (routeId: string | null): boolean => routeId !== null && DECKS.route.holds(routeId) && routeId.endsWith('/[id]/edit');

export const FINALS = '/(hub)/(live)/decks/finals';

/** 머리줄의 제목. 비교 화면은 실험에만 있어 페이지 목록에 올리지 않는다 */
export const titleAt = (routeId: string | null): string =>
	routeId === '/(hub)/w/[name]/changes' ? '바뀐 슬라이드' :
	routeId === FINALS ? '최종본' : choosingAt(routeId) ? '버전 고르기' : pageAt(routeId)?.label ?? '';
