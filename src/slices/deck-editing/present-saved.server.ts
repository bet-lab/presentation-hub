import { SaveTag } from './save-state.values.ts';

/** 이 요청에서 저장 API가 확인한 원문의 태그다. */
export type SavedPresentation = SaveTag;

const refused = (status: number, message: string) => new Response(message, {
	status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
});

/** 발표 문서는 전체 쿼리를, 사본만 여는 기존 호출부는 사본 이름을 건넨다. */
export type PresentationQuery = URLSearchParams | string | null;

/**
 * 처음 문서를 열 때는 준비창에서 확인한 판이어야 한다. 그 뒤에는 지금 저장한 판을 다시 확인한다.
 * 저장 큐가 반영을 끝내야 할 수 있으므로, 발표 파일을 고정하는 구간에 들어가기 전에 조회한다.
 */
export async function withSavedPresentation(
	query: PresentationQuery, read: (request: Request) => Promise<Response>,
	open: (copy: string | null, condition?: SavedPresentation) => Promise<Response>
) {
	if (typeof query === 'string' || query === null) return open(query);
	const copy = query.get('copy');
	const saved = query.getAll('saved');
	const source = query.getAll('source');
	if (!saved.length && !source.includes('saved')) return open(copy);
	const expected = saved.length ? SaveTag.parse('"' + saved[0] + '"') : null;
	if (copy !== null || saved.length + source.length !== 1 || (saved.length && !expected)) {
		return refused(400, '발표 주소에 저장본을 하나만 지정하세요. 편집기의 ‘발표 준비’에서 다시 열 수 있습니다.');
	}
	const response = await read(new Request('http://localhost/', { method: 'HEAD' }));
	const current = response.ok && SaveTag.parse(response.headers.get('etag'));
	if (!current) return refused(503, '저장본을 확인하지 못했습니다. 편집기의 ‘발표 준비’에서 다시 확인하세요.');
	if (expected && current.text !== expected.text) {
		return refused(409, '확인한 저장본이 바뀌었습니다. 편집기의 ‘발표 준비’에서 저장본을 다시 확인하세요.');
	}
	return open(null, current);
}

/** 저장 API는 커밋을 읽는다. 두 문서 모두 실제로 그릴 파일의 원문이 이와 같을 때만 연다. */
export async function presentIfSaved(
	expected: SavedPresentation | undefined, tag: string | undefined, render: (query: string) => Promise<Response>
) {
	if (!expected) return render('');
	if (tag !== expected.text) return refused(409, '덱 파일과 저장본이 다릅니다. 허브 밖의 변경을 저장하거나 되돌린 뒤 ‘발표 준비’에서 저장본을 다시 확인하세요.');
	return render('?source=saved');
}
