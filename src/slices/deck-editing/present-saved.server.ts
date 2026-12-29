import { SaveTag } from './save-state.values.ts';

/** 준비창에서 본 저장본만 연다. 발표자 보기를 나중에 열 때도 같은 조건을 건다. */
export type SavedPresentation = SaveTag;

const refused = (status: number, message: string) => new Response(message, {
	status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
});

/** 발표 문서는 전체 쿼리를, 사본만 여는 기존 호출부는 사본 이름을 건넨다. */
export type PresentationQuery = URLSearchParams | string | null;

/** 사본을 읽기 전에 두 조건을 함께 쓴 주소를 거른다. 조건이 없는 기존 발표는 지금 판을 그대로 연다. */
export async function withSavedPresentation(
	query: PresentationQuery, open: (copy: string | null, condition?: SavedPresentation) => Promise<Response>
) {
	if (typeof query === 'string' || query === null) return open(query);
	const copy = query.get('copy');
	const saved = query.getAll('saved');
	if (saved.length === 0) return open(copy);
	const expected = SaveTag.parse('"' + saved[0] + '"');
	if (copy !== null || saved.length !== 1 || !expected) {
		return refused(400, '발표 주소에 저장본을 하나만 지정하세요. 편집기의 ‘발표 준비’에서 다시 열 수 있습니다.');
	}
	return open(null, expected);
}

/** 두 문서 모두 따로 읽은 파일이나 목록이 아니라 실제로 그릴 원문의 태그와 비교한다. */
export async function presentIfSaved(
	expected: SavedPresentation | undefined, tag: string | undefined, render: (query: string) => Promise<Response>
) {
	if (!expected) return render('');
	if (tag !== expected.text) return refused(409, '확인한 저장본이 바뀌었거나 사라졌습니다. 편집기의 ‘발표 준비’에서 저장본을 다시 확인하세요.');
	return render('?saved=' + expected.text.slice(1, -1));
}
