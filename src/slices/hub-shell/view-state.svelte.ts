// 보기 상태(허브 화면 계획 6.1절). 주소의 ? 뒤가 정본이고, 화면 부품이 따로 들고 있지 않는다. 해시는 쓰지 않는다.
// 다른 슬라이스의 화면은 이 파일을 import하지 못하므로, 공개 면이 이 함수 묶음을 짓는 함수를 내주고 배선이 페이지 화면의 속성으로 넘긴다.
// 실제 이동은 지을 때 받은 함수가 한다. 이 모듈은 지금 경로를 resolve() 에 넣지 못한다(경로 이름 리터럴이 아니다).
// 페이지의 배선이 제 경로 이름으로 그 함수를 짓는다. 예: (search, options) => goto(resolve(`/(hub)/(live)/decks${search}`), options)
import { page } from '$app/state';
import { ViewQuery } from './view-query.values.ts';

/** 보기 상태를 바꿀 때의 이동 선택값. 기록을 쌓지 않고 스크롤과 초점을 둔다 */
export type ViewMove = { replace: true; reset: false; shallow: boolean };

/** 같은 페이지에서 ? 뒤만 search('' 이나 ? 로 시작하는 글)로 바꿔 이동한다 */
export type ViewGo = (search: '' | `?${string}`, options: ViewMove) => Promise<void>;

export type ViewState = {
	/** ? 뒤의 이름 하나. 없으면 null 이다 */
	get(name: string): string | null;
	/**
	 * 이름 하나를 바꾸거나(value) 지운다(null 이나 빈 값).
	 * load 가 읽지 않는 순수한 보기 상태는 shallow 를 켜서 load 를 다시 돌리지 않는다
	 */
	set(name: string, value: string | null, o?: { shallow?: boolean }): Promise<void>;
};

/** 지금 물음. 얕은 이동 뒤에는 page.url 이 그려진 경로에 남고 목적지는 page.shallow.url 에 있다 */
export const currentViewSearch = (): string => (page.shallow?.url ?? page.url).search;
const currentQuery = (): ViewQuery => ViewQuery.of(currentViewSearch());

/** 보기 상태를 읽고 바꾸는 함수 묶음. 읽기는 반응형이라 화면이 읽으면 주소가 바뀔 때 다시 그린다 */
export function createViewState(go: ViewGo): ViewState {
	return {
		get: (name) => currentQuery().get(name),
		set: (name, value, o = {}) => go(currentQuery().with(name, value).search, { replace: true, reset: false, shallow: o.shallow === true })
	};
}
