// 라이브와 작업 공간을 오갈 때 건너편에서 열 주소. 보던 페이지와 그 보기 조건을 지킨다. 머리줄의 메뉴와 명령 팔레트가 함께 쓴다.
import { page } from '$app/state';
import { DECKS, pageAt, REQUESTS, SCENES } from './pages.values.ts';
import { ViewQuery } from './view-query.values.ts';
import { currentViewSearch } from './view-state.svelte.ts';

/** 덱 목록의 새 덱 표시와, 그쪽 저장소에만 있는 요청 하나는 건너편에서 뜻이 없다. 나머지 화면은 모르는 값을 스스로 무시한다 */
const KEPT = new Map([[DECKS, ['view', 'sort', 'q']], [REQUESTS, ['q', 'status', 'requester', 'deckFilter']]]);
/** 라이브에만 있는 화면. 그 보기 조건은 건너편의 덱 목록에서 다른 것을 거른다 */
const FINALS = '/(hub)/(live)/decks/finals';

/**
 * 건너편의 경로 이름과 물음. 부르는 쪽이 갈 곳에 맞는 하나를 resolve() 에 넣는다. 화면이 읽으면 지금 주소가 바뀔 때 다시 짓는다.
 * 편집하던 덱은 건너편에 없을 수 있다. 첫 화면의 주소에 적어 보내면 서버가 있는지 보고 그 편집기나 덱 목록으로 보낸다
 */
export function counterpart() {
	const at = pageAt(page.route.id);
	const deck = at === DECKS ? page.params.id : undefined;
	if (at === null || deck !== undefined) {
		const from = ViewQuery.of(currentViewSearch());
		const { search } = ViewQuery.of('').with('deck', deck ?? null)
			.with('segment', deck ? from.get('segment') : null).with('beat', deck ? from.get('beat') : null);
		return { live: `/${search}`, workspace: `/w/[name]${search}` } as const;
	}
	const view = ViewQuery.of(page.route.id === FINALS ? '' : currentViewSearch());
	const { search } = KEPT.get(at)?.reduce((query, key) => query.with(key, view.get(key)), ViewQuery.of('')) ?? view;
	// 장면 화면은 라이브에 없어 슬라이드 모음을 연다. 고른 장면과 견주던 덱은 그 화면에서 뜻이 없다
	const live = at === SCENES ? ViewQuery.of('').search : search;
	return { live: `${at.route.live.id}${live}`, workspace: `${at.route.workspace.id}${search}` } as const;
}
