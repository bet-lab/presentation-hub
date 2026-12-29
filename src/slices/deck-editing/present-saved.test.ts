import { describe, expect, it, vi } from 'vitest';
import { presentIfSaved, withSavedPresentation, type SavedPresentation } from './present-saved.server.ts';

const saved = 'a'.repeat(64);
const condition = '?saved=' + saved;

describe('발표 문서가 실제로 연 저장본', () => {
	it('요청한 원문의 강한 태그와 같을 때만 열고 발표자 보기에 같은 조건을 넘긴다', async () => {
		const reply = await withSavedPresentation(new URLSearchParams(condition), async (copy, chosen) => {
			expect(copy).toBeNull();
			const render = vi.fn(async (query: string) => new Response(query));
			const result = await presentIfSaved(chosen, '"' + saved + '"', render);
			expect(await result.text()).toBe(condition);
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
	});

	it.each(['saved=', 'saved=x', 'saved=' + saved.toUpperCase(), condition + '&saved=' + saved, condition + '&copy=', 'copy=x&saved=' + saved])(
		'잘못된 조건이거나 사본과 섞이면 덱이나 사본을 읽기 전에 막는다 (%s)', async (query) => {
			const open = vi.fn(async () => new Response());
			const result = await withSavedPresentation(new URLSearchParams(query), open);
			expect(result.status).toBe(400);
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(open).not.toHaveBeenCalled();
		}
	);

	it('일반 발표·사본·카드에는 조건을 더하지 않는다', async () => {
		const open = vi.fn(async (copy: string | null, chosen?: SavedPresentation) => {
			expect(chosen).toBeUndefined();
			return new Response(copy);
		});
		for (const source of [null, new URLSearchParams(), 'x', new URLSearchParams('copy=x')]) await withSavedPresentation(source, open);
		expect(open.mock.calls).toEqual([[null], [null], ['x'], ['x']]);
	});
});
