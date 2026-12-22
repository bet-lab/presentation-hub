/** 보기 상태와 목록 필터. 태그와 항목 이름을 URL에서 직접 파일 경로로 쓰지 않는다. */
import type { LibraryItemJson } from './item.wire.ts';

export const kinds = { '': '전체', site: '사이트', deck: '발표 자료', effect: '효과', taste: '취향', asset: '애셋' };
const instructions = new Map(Object.entries({
	site: '사이트 화면과 스크롤 영상을 모읍니다. pnpm --dir <허브> ref:site <주소>',
	deck: '발표 자료의 PDF와 쪽별 측정값을 모읍니다. pnpm --dir <허브> ref:deck <PDF 파일>',
	effect: '눈여겨본 움직임을 모읍니다. pnpm --dir <허브> ref:effect <영상 파일 또는 주소> --from <초> --to <초>',
	taste: '참고 항목에서 눈여겨본 배치와 움직임을 캔버스로 모읍니다. pnpm --dir <허브> ref:canvas <폴더> --from <원래 항목 id>',
	asset: '참고에서 모은 그림, 영상, 색과 글꼴을 여기에 표시합니다.'
}));

/** 알려진 탭만 사용하고 검색어의 입력 중 공백은 보존한다. */
export function readFilters(query: URLSearchParams) {
	const tab = query.get('tab') ?? '';
	return {
		tab: Object.hasOwn(kinds, tab) ? tab : '', tag: query.get('tag') ?? '', search: query.get('q') ?? '',
		favorites: query.get('favorites') === '1', dense: query.get('dense') === '1'
	};
}

/** 거르개와 같은 물음을 쓰되 항목·조각 선택은 포함하지 않는다. */
export type Filters = ReturnType<typeof readFilters>;

/** 검색은 제목, 태그, 수집 노트와 식별자에서 한다. */
export function matches(item: LibraryItemJson, filters: Filters) {
	return (!filters.tab || item.kind === filters.tab) && (!filters.tag || item.tags.includes(filters.tag)) &&
		(!filters.favorites || item.favorite) &&
		[item.id, item.title, item.notes, ...item.tags].join(' ').toLowerCase().includes(filters.search.trim().toLowerCase());
}

/** 조건으로 숨겨진 항목과 아직 수집하지 않은 종류를 구별한다. */
export function emptyText(items: LibraryItemJson[], filters: Filters) {
	if (items.some((item) => !filters.tab || item.kind === filters.tab)) return '조건에 맞는 참고가 없습니다.';
	return instructions.get(filters.tab) ?? '아직 모은 참고가 없습니다. 작업 사본에서 pnpm --dir <허브> ref:site <주소>로 시작하세요.';
}
