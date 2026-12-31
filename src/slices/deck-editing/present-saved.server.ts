import { runAddress, type RunAddress } from './run.server.ts';
import { SaveTag } from './save-state.values.ts';

/** 준비창에서 확인한 한 판 또는 이미 열린 창에서 다시 확인할 최신 저장본이다. */
export type SavedPresentation = SaveTag | 'latest';

const refused = (status: number, message: string) => new Response(message, {
	status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
});

/** 발표 문서는 전체 쿼리를, 사본만 여는 기존 호출부는 사본 이름을 건넨다. */
export type PresentationQuery = URLSearchParams | string | null;

/** 발표자 보기는 이미 저장본으로 시작한 창을 다시 열 때만 새 덱 이름을 따른다. */
export function missingSavedPresenter(source: SavedPresentation | undefined, response: Response, address?: RunAddress) {
	return (source === 'latest' || !!address?.order) && response.status === 404;
}

/** 사본을 읽기 전에 잘못 섞인 주소를 거른다. 판의 대조는 발표 파일을 읽는 구간에서 한다. */
export async function withSavedPresentation(
	query: PresentationQuery, open: (copy: string | null, condition?: SavedPresentation, address?: RunAddress) => Promise<Response>
) {
	if (typeof query === 'string' || query === null) return open(query);
	if (query.getAll('run').length > 1 || query.getAll('order').length > 1 || (query.has('order') && !query.get('run'))) {
		return refused(400, '발표 구성을 하나만 지정하세요.');
	}
	const address = runAddress(query);
	const copy = query.get('copy');
	const saved = query.getAll('saved');
	const source = query.getAll('source');
	if (!saved.length && !source.includes('saved')) return address.run === undefined ? open(copy) : open(copy, undefined, address);
	const expected = saved.length ? SaveTag.parse('"' + saved[0] + '"') : null;
	if (copy !== null || saved.length + source.length !== 1 || (saved.length && !expected)) {
		return refused(400, '발표 주소에 저장본을 하나만 지정하세요. 편집기의 ‘발표 준비’에서 다시 열 수 있습니다.');
	}
	return open(null, expected ?? 'latest', address);
}

/** 세대와 함께 연 덱과 같은 체크아웃의 저장본을 견준다. 이름을 바꿔 둘 다 없을 때만 옛 주소를 잇는다. */
export async function presentIfSaved(
	expected: SavedPresentation | undefined, tag: string | undefined, read: () => Promise<string | null>,
	render: (query: string) => Promise<Response>, choice?: Response
) {
	if (!expected) return choice ?? render('');
	const current = await read().catch(() => undefined);
	if (current === undefined || (current !== null && !SaveTag.parse(current))) {
		return refused(503, '저장본을 확인하지 못했습니다. 편집기의 ‘발표 준비’에서 다시 확인하세요.');
	}
	if (expected === 'latest' && current === null && tag === undefined) return refused(404, '저장한 덱을 찾지 못했습니다.');
	if (expected !== 'latest' && current !== expected.text) {
		return refused(409, '확인한 저장본이 바뀌었습니다. 편집기의 ‘발표 준비’에서 저장본을 다시 확인하세요.');
	}
	if (tag !== current) return refused(409, '덱 파일과 저장본이 다릅니다. 허브 밖의 변경을 저장하거나 되돌린 뒤 ‘발표 준비’에서 저장본을 다시 확인하세요.');
	return choice ?? render('?source=saved');
}
