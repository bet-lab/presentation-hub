/** 보기 상태와 목록 필터. 태그와 항목 이름을 URL에서 직접 파일 경로로 쓰지 않는다. */
import type { LibraryItemJson } from './item.wire.ts';

export const kinds = { '': '전체', site: '사이트', deck: '발표 자료', effect: '효과', taste: '취향', asset: '애셋' };
export const opinions = { like: '좋아요', dislike: '싫어요', none: '판정 전' };
/** 빈 종류를 말할 때의 주어. */
const subjects = new Map(Object.entries({ site: '사이트가', deck: '발표 자료가', effect: '효과가', taste: '취향이', asset: '애셋이' }));

/** 알려진 탭만 사용하고 검색어의 입력 중 공백은 보존한다. */
export function readFilters(query: URLSearchParams) {
	const tab = query.get('tab') ?? '';
	const mark = query.get('mark') ?? '';
	return {
		tab: Object.hasOwn(kinds, tab) ? tab : '', tag: query.get('tag') ?? '', search: query.get('q') ?? '',
		mark: Object.hasOwn(opinions, mark) ? mark : '',
		favorites: query.get('favorites') === '1', dense: query.get('dense') === '1'
	};
}

/** 거르개와 같은 물음을 쓰되 항목·조각 선택은 포함하지 않는다. */
export type Filters = ReturnType<typeof readFilters>;

/** 저장된 판정의 필터 이름. */
export const opinion = (item: LibraryItemJson) => item.marks?.like == null ? 'none' : item.marks.like ? 'like' : 'dislike';

/** 덱의 본문은 길다. 항목이 그대로인 동안 소문자로 바꾼 글을 한 번만 만든다. */
const texts = new WeakMap<LibraryItemJson, { item: string; pages: string[] }>();
/** PDF에서 뽑은 한글은 자모가 나뉘어 있을 수 있어 같은 꼴로 모은다. */
const plain = (parts: (string | undefined)[]) => parts.filter(Boolean).join('\n').normalize('NFC').toLowerCase();

function textOf(item: LibraryItemJson) {
	let found = texts.get(item);
	if (!found) {
		found = {
			item: plain([item.id, item.title, item.notes, ...item.tags, ...item.marks?.reasons ?? [], item.marks?.note]),
			pages: item.kind === 'deck' ? item.detail?.pages.map((page) => plain([page.text, page.note])) ?? [] : []
		};
		texts.set(item, found);
	}
	return found;
}

/** 검색어의 낱말이 모두 있으면 찾은 것이다. 항목에 없는 낱말은 한 쪽의 본문에 모여 있어야 하고, 그때는 그 쪽 번호도 준다. */
export function find(item: LibraryItemJson, search: string): { page?: number } | null {
	const words = plain([search]).split(/\s+/).filter(Boolean);
	const text = textOf(item);
	const rest = words.filter((word) => !text.item.includes(word));
	if (!rest.length) return {};
	const index = text.pages.findIndex((page) => rest.every((word) => page.includes(word)));
	return index < 0 ? null : { page: index + 1 };
}

/** 목록에 보일 항목인지 모든 조건을 함께 본다. */
export function matches(item: LibraryItemJson, filters: Filters) {
	return (!filters.tab || item.kind === filters.tab) && (!filters.tag || item.tags.includes(filters.tag)) &&
		(!filters.favorites || !!item.favorite) && (!filters.mark || opinion(item) === filters.mark) &&
		find(item, filters.search) !== null;
}

/** 판정마다 몇 개인지 센다. 판정을 뺀 나머지 조건은 지금 필터를 따른다. */
export function countOpinions(items: LibraryItemJson[], filters: Filters) {
	const counts = { like: 0, dislike: 0, none: 0 };
	for (const item of items) if (matches(item, { ...filters, mark: '' })) counts[opinion(item)]++;
	return counts;
}

/** 모은 것이 있는 종류와 지금 고른 종류만 단추로 둔다. */
export function shownKinds(items: LibraryItemJson[], filters: Filters) {
	return Object.entries(kinds).filter(([key]) => !key || key === filters.tab || items.some((item) => item.kind === key));
}

/** 조건으로 숨겨진 항목과 아직 모으지 않은 종류를 구별한다. */
export function emptyText(items: LibraryItemJson[], filters: Filters) {
	if (items.some((item) => !filters.tab || item.kind === filters.tab)) return '조건에 맞는 참고가 없습니다.';
	const subject = subjects.get(filters.tab);
	return subject ? `아직 모은 ${subject} 없습니다.` : '아직 모은 참고가 없습니다. 에이전트에게 참고할 사이트 주소를 주고 추가해 달라고 하세요.';
}
