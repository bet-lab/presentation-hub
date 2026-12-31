import { describe, expect, it, vi } from 'vitest';
import { applyWriteReview, loadWriteReview } from './write-review.client.ts';
import { readWriteReview } from './write-review.wire.ts';

const review = {
	state: 'changed',
	message: '외부 수정이 있습니다.',
	changes: [{ path: 'decks/demo/deck.json', kind: 'modified', before: 'a', after: 'b' }]
};

describe('라이브 변경 검토 HTTP 경계', () => {
	it('기본 예제 표식은 읽기 전용 응답에서만 받는다', () => {
		const message = '예제의 덱을 볼 수 있습니다.';
		const disabled = { state: 'disabled', message, changes: [] };
		expect(readWriteReview({ ...disabled, example: true }, null)).toEqual({ state: 'disabled', message, example: true });
		expect(readWriteReview(disabled, null)).toEqual({ state: 'disabled', message });
		expect(readWriteReview({ ...disabled, state: 'blocked', example: true }, null)).toBeNull();
	});

	it.each([null, '', '*', 'W/"v1"', '"a", "b"', '"a b"'])('강한 태그가 아니면 변경을 검토할 수 없다 (%s)', (tag) => {
		expect(readWriteReview(review, tag)).toBeNull();
	});

	it('파일 목록이 비거나 경로가 중복되거나 형식이 틀리면 거절한다', () => {
		for (const changes of [[], [...review.changes, ...review.changes], [{ ...review.changes[0], after: {} }]]) {
			expect(readWriteReview({ ...review, changes }, '"v1"')).toBeNull();
		}
	});

	it('실행 모드 전후를 보존하고 파일 유무 또는 Git 모드가 맞지 않으면 거절한다', () => {
		const mixed = { ...review.changes[0], modes: { before: '100644', after: '100755' } };
		const tag = '"mixed"';
		expect(readWriteReview({ ...review, changes: [mixed] }, tag)).toMatchObject({ changes: [mixed], tag });
		for (const entry of [
			{ ...mixed, modes: { before: '100600', after: '100755' } },
			{ ...mixed, modes: { before: '100644' } },
			{ ...mixed, modes: { before: null, after: '100755' } },
			{ ...mixed, kind: 'added' },
			{ ...mixed, kind: 'mode', modes: { before: '100755', after: '100755' } }
		]) {
			expect(readWriteReview({ ...review, changes: [entry] }, tag)).toBeNull();
		}
	});

	it('검토할 수 없을 때는 전체 개수와 앞의 이름을 읽고, 개수보다 이름이 많으면 거절한다', () => {
		const stop = { state: 'blocked', message: '바뀐 파일이 많습니다.', changes: [] };
		const files = { count: 36, names: ['decks/a/deck.json'] };
		expect(readWriteReview({ ...stop, files }, null)).toEqual({ state: 'blocked', message: stop.message, files });
		expect(readWriteReview(stop, null)).toEqual({ state: 'blocked', message: stop.message });
		expect(readWriteReview({ ...stop, files: { count: 1, names: ['a', 'b'] } }, null)).toBeNull();
		expect(readWriteReview({ ...stop, files: { count: 0, names: [] } }, null)).toBeNull();
	});

	it('강한 태그를 읽은 그대로 확인 요청에 붙인다', async () => {
		const url = '/api/hub/write-review';
		const tag = '"opaque:1"';
		const get = vi.fn<typeof fetch>().mockResolvedValue(Response.json(review, { headers: { etag: tag } }));
		expect(await loadWriteReview(url, new AbortController().signal, get)).toEqual({ ...review, tag });

		const post = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
		expect(await applyWriteReview(url, 'discard', tag, post)).toEqual({ outcome: 'resolved' });
		expect(post).toHaveBeenCalledExactlyOnceWith(url, {
			method: 'POST',
			cache: 'no-store',
			redirect: 'error',
			headers: { 'content-type': 'application/json', 'if-match': tag },
			body: '{"action":"discard"}'
		});
	});

	it('바뀐 판과 거절, 끝내지 못한 검사를 구분하고 결과를 모르면 쓰기를 반복하지 않는다', async () => {
		const url = '/api/hub/write-review';
		const post = vi.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response(null, { status: 412 }))
			.mockResolvedValueOnce(Response.json({ message: '제목이 비었습니다.' }, { status: 422 }))
			.mockResolvedValueOnce(Response.json({ message: '적용하지 않았습니다.' }, { status: 424 }))
			.mockResolvedValueOnce(new Response(null, { status: 503 }));
		expect(await applyWriteReview(url, 'accept', '"v1"', post)).toEqual({ outcome: 'stale' });
		expect(await applyWriteReview(url, 'accept', '"v1"', post)).toEqual({ outcome: 'rejected', message: '제목이 비었습니다.' });
		expect(await applyWriteReview(url, 'accept', '"v1"', post)).toEqual({ outcome: 'rejected', message: '적용하지 않았습니다.' });
		await expect(applyWriteReview(url, 'accept', '"v1"', post)).rejects.toThrow();
		expect(post).toHaveBeenCalledTimes(4);
	});
});
