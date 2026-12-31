import { describe, expect, it, vi } from 'vitest';
import { missingSavedPresenter, presentIfSaved, withSavedPresentation, type SavedPresentation } from './present-saved.server.ts';

const saved = 'a'.repeat(64);
const tag = '"' + saved + '"';
const condition = '?saved=' + saved;
const latest = '?source=saved';

describe('발표 문서가 실제로 연 저장본', () => {
	it.each([condition, latest])('저장본과 파일의 원문이 같을 때만 열고 발표자 보기에는 최신 저장본을 지정한다 (%s)', async (query) => {
		const read = vi.fn(async () => tag);
		const reply = await withSavedPresentation(new URLSearchParams(query), async (copy, chosen) => {
			expect(copy).toBeNull();
			expect(read).not.toHaveBeenCalled();
			const render = vi.fn(async (query: string) => new Response(query));
			const result = await presentIfSaved(chosen, tag, read, render);
			expect(await result.text()).toBe(latest);
			expect(read).toHaveBeenCalledOnce();
			for (const different of [undefined, '', saved, '"changed"', 'W/' + tag]) {
				const blocked = await presentIfSaved(chosen, different, read, render);
				expect(blocked.status).toBe(409);
				expect(blocked.headers.get('cache-control')).toBe('no-store');
				expect(await blocked.text()).toContain('저장본을 다시 확인하세요');
			}
			expect(render).toHaveBeenCalledOnce();
			return new Response();
		});
		expect(reply.status).toBe(200);
	});

	it('다른 곳에서 저장했을 때 최초의 조건은 거절하고, 이미 열린 두 창은 새로 저장한 판을 대조한다', async () => {
		const after = '"' + 'b'.repeat(64) + '"';
		const render = vi.fn(async () => new Response());
		const open = (_copy: string | null, chosen?: SavedPresentation) => presentIfSaved(chosen, after, async () => after, render);
		const denied = await withSavedPresentation(new URLSearchParams(condition), open);
		expect(denied.status).toBe(409);
		expect(denied.headers.get('cache-control')).toBe('no-store');
		expect(render).not.toHaveBeenCalled();
		const resumed = await withSavedPresentation(new URLSearchParams(latest), open);
		expect(resumed.status).toBe(200);
		expect(render).toHaveBeenCalledOnce();
	});

	it.each([condition, latest])('조회 실패나 불완전한 응답일 때 작업 파일로 대신하지 않는다 (%s)', async (query) => {
		const render = vi.fn(async () => new Response());
		for (const read of [async () => 'weak', async () => { throw new Error('checkout'); }]) {
			const denied = await withSavedPresentation(new URLSearchParams(query), (_copy, chosen) => presentIfSaved(chosen, tag, read, render));
			expect(denied.status).toBe(503);
			expect(denied.headers.get('cache-control')).toBe('no-store');
		}
		expect(render).not.toHaveBeenCalled();
	});

	it('작업 파일과 커밋에 모두 없는 덱의 재개 주소만 이름 변경을 따라간다', async () => {
		const render = vi.fn(async () => new Response());
		const status = async (query: string, current: string | null, file: string | undefined) =>
			(await withSavedPresentation(new URLSearchParams(query), (_copy, chosen) =>
				presentIfSaved(chosen, file, async () => current, render))).status;
		expect(await status(latest, null, undefined)).toBe(404);
		expect(await status(condition, null, undefined)).toBe(409);
		for (const query of [condition, latest]) {
			expect(await status(query, null, tag)).toBe(409);
			expect(await status(query, tag, undefined)).toBe(409);
		}
		expect(render).not.toHaveBeenCalled();
	});

	it('발표자 보기에서는 저장본을 다시 여는 주소의 404만 새 이름을 찾는다', async () => {
		for (const query of ['', 'copy=copy', condition, latest]) {
			await withSavedPresentation(new URLSearchParams(query), async (_copy, chosen) => {
				for (const status of [200, 404, 409, 503]) {
					const answer = new Response(null, { status });
					expect(missingSavedPresenter(chosen, answer)).toBe(query === latest && status === 404);
				}
				return new Response();
			});
		}
	});

	it.each(['run=a&run=b', 'order=old', 'run=&order=old', 'run=a&order=old&order=new', 'saved=', 'saved=x', 'saved=' + saved.toUpperCase(), condition + '&saved=' + saved, condition + '&copy=', 'copy=x&saved=' + saved,
		condition + '&source=saved', latest + '&source=saved', latest + '&copy=x', latest + '&saved='])(
		'잘못된 조건이거나 사본과 섞이면 덱이나 사본을 읽기 전에 막는다 (%s)', async (query) => {
			const open = vi.fn(async () => new Response());
			const result = await withSavedPresentation(new URLSearchParams(query), open);
			expect(result.status).toBe(400);
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(open).not.toHaveBeenCalled();
		}
	);

	it('일반 발표·사본·카드에는 조건을 더하거나 저장본을 조회하지 않는다', async () => {
		const read = vi.fn(async () => tag);
		const open = vi.fn(async (copy: string | null, chosen?: SavedPresentation) => {
			expect(chosen).toBeUndefined();
			return presentIfSaved(chosen, tag, read, async () => new Response(copy));
		});
		for (const source of [null, new URLSearchParams(), 'x', new URLSearchParams('copy=x')]) await withSavedPresentation(source, open);
		expect(open.mock.calls).toEqual([[null], [null], ['x'], ['x']]);
		expect(read).not.toHaveBeenCalled();
	});
});
