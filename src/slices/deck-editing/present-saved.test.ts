import { describe, expect, it, vi } from 'vitest';
import { presentIfSaved, withSavedPresentation, type SavedPresentation } from './present-saved.server.ts';

const saved = 'a'.repeat(64);
const condition = '?saved=' + saved;
const latest = '?source=saved';
const head = (tag = saved) => new Response(null, { headers: { etag: '"' + tag + '"' } });

describe('발표 문서가 실제로 연 저장본', () => {
	it.each([condition, latest])('저장본과 파일의 원문이 같을 때만 열고 발표자 보기에는 최신 저장본을 지정한다 (%s)', async (query) => {
		const read = vi.fn(async (request: Request) => {
			expect(request.method).toBe('HEAD');
			expect(request.headers.has('x-presenter-tag')).toBe(false);
			return head();
		});
		const reply = await withSavedPresentation(new URLSearchParams(query), read, async (copy, chosen) => {
			expect(copy).toBeNull();
			const render = vi.fn(async (query: string) => new Response(query));
			const result = await presentIfSaved(chosen, '"' + saved + '"', render);
			expect(await result.text()).toBe(latest);
			for (const tag of [undefined, '', saved, '"changed"', 'W/"' + saved + '"']) {
				const blocked = await presentIfSaved(chosen, tag, render);
				expect(blocked.status).toBe(409);
				expect(blocked.headers.get('cache-control')).toBe('no-store');
				expect(await blocked.text()).toContain('저장본을 다시 확인하세요');
			}
			expect(render).toHaveBeenCalledOnce();
			return new Response();
		});
		expect(reply.status).toBe(200);
		expect(read).toHaveBeenCalledOnce();
	});

	it('다른 곳에서 저장했을 때 최초의 조건은 거절하고, 이미 열린 두 창은 새로 저장한 판을 대조한다', async () => {
		const after = 'b'.repeat(64);
		const read = async () => head(after);
		const open = vi.fn(async (_copy: string | null, chosen?: SavedPresentation) => new Response(chosen?.text));
		const denied = await withSavedPresentation(new URLSearchParams(condition), read, open);
		expect(denied.status).toBe(409);
		expect(denied.headers.get('cache-control')).toBe('no-store');
		expect(open).not.toHaveBeenCalled();
		const resumed = await withSavedPresentation(new URLSearchParams(latest), read, open);
		expect(await resumed.text()).toBe('"' + after + '"');
	});

	it.each([condition, latest])('조회 실패나 불완전한 응답일 때 작업 파일로 대신하지 않는다 (%s)', async (query) => {
		const open = vi.fn(async () => new Response());
		for (const response of [head('weak'), new Response(), new Response(null, { status: 503 })]) {
			const denied = await withSavedPresentation(new URLSearchParams(query), async () => response, open);
			expect(denied.status).toBe(503);
			expect(denied.headers.get('cache-control')).toBe('no-store');
		}
		expect(open).not.toHaveBeenCalled();
	});

	it.each(['saved=', 'saved=x', 'saved=' + saved.toUpperCase(), condition + '&saved=' + saved, condition + '&copy=', 'copy=x&saved=' + saved,
		condition + '&source=saved', latest + '&source=saved', latest + '&copy=x', latest + '&saved='])(
		'잘못된 조건이거나 사본과 섞이면 덱이나 사본을 읽기 전에 막는다 (%s)', async (query) => {
			const open = vi.fn(async () => new Response());
			const read = vi.fn(async () => head());
			const result = await withSavedPresentation(new URLSearchParams(query), read, open);
			expect(result.status).toBe(400);
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(read).not.toHaveBeenCalled();
			expect(open).not.toHaveBeenCalled();
		}
	);

	it('일반 발표·사본·카드에는 조건을 더하지 않는다', async () => {
		const open = vi.fn(async (copy: string | null, chosen?: SavedPresentation) => {
			expect(chosen).toBeUndefined();
			return new Response(copy);
		});
		const read = vi.fn(async () => head());
		for (const source of [null, new URLSearchParams(), 'x', new URLSearchParams('copy=x')]) await withSavedPresentation(source, read, open);
		expect(open.mock.calls).toEqual([[null], [null], ['x'], ['x']]);
		expect(read).not.toHaveBeenCalled();
	});
});
