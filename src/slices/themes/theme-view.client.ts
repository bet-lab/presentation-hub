/** 편집기에 다녀오거나 실험에서 라이브로 옮길 때 이어 쓸 보기. 주소의 정본은 화면이고, 탭에는 마지막 덱 하나의 것만 남긴다. */
import { readThemeView, type ThemeView } from './comparison.wire.ts';

const key = 'ph-theme-view';
/** 목록을 줄이고 늘어놓는 조건. 어느 공간에서나 뜻이 같다 */
const LAYOUT = ['view', 'set', 'language', 'status'];
const KEPT = ['theme', 'other', 'candidate', ...LAYOUT];

const pick = (query: string, names: readonly string[]) =>
	Object.fromEntries([...new URLSearchParams(query)].filter(([name]) => names.includes(name)));

export const layoutOf = (query: string) => pick(query, LAYOUT);

export function rememberThemeView(workspace: string | null, deck: string, query: string) {
	const record: ThemeView = { workspace, deck, search: new URLSearchParams(pick(query, KEPT)).toString() };
	try {
		sessionStorage.setItem(key, JSON.stringify(record));
	} catch {
		// 저장소를 쓸 수 없으면 편집기의 덱과 장면만 이어 간다.
	}
}

/** 편집기는 덱과 장면만 적어 보낸다. 테마나 보기를 적은 주소는 그대로 연다. */
export function returningThemeView(workspace: string | null, deck: string, query: string): Record<string, string> {
	if (!new URLSearchParams(query).has('segment') || Object.keys(pick(query, KEPT)).length) return {};
	try {
		const record = readThemeView(sessionStorage.getItem(key) ?? '');
		return record.workspace === workspace && record.deck === deck ? pick(record.search, KEPT) : {};
	} catch {
		return {};
	}
}
