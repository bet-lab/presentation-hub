/** 상세를 읽는 동안에도 판정 칸이 보이고, 항목을 넘기며 판정을 이어서 한다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, part, showLibrary } from './library-screen-harness.svelte.ts';

const { showFailure, clearFailure } = vi.hoisted(() => ({ showFailure: vi.fn(), clearFailure: vi.fn() }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure, clearFailure }));
vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const items: LibraryItemJson[] = ['첫 화면', '다음 화면', '끝 화면'].map((title, i) => ({ ...fields, id: 'site-' + i, kind: 'site', title }));

it('다음 항목으로 가면 판정 칸은 같은 자리에서 그 항목의 판정을 받고, 앞 항목의 초안은 남는다', async () => {
	const { button, click, query, target } = await showLibrary(items, 'item=site-0');
	const mark = () => part(target, '[aria-labelledby="library-mark-heading"]');
	// 본문만 스크롤하는 칸 안에 판정이 있으면 긴 본문을 다 내려야 보인다.
	const content = part(target, '.library-detail-content');
	expect(content.contains(target.querySelector('[aria-label="크게 보기"]'))).toBe(true);
	expect(content.contains(mark())).toBe(false);

	await click('좋아요', mark());
	button('다음 항목').focus();
	await click('다음 항목');
	expect(query().item).toBe('site-1');
	expect(document.activeElement).toBe(button('다음 항목'));
	expect(button('좋아요', mark()).getAttribute('aria-pressed')).toBe('false');
	await click('싫어요', mark());
	await click('이전 항목');
	expect(button('좋아요', mark()).getAttribute('aria-pressed')).toBe('true');
});

it('저장하는 동안에도 다음 항목을 바로 판정하고, 뒤에서 실패한 저장은 제목과 까닭을 알려 그 항목으로 돌아가게 한다', async () => {
	const gate = Promise.withResolvers<void>();
	const listed = '"' + 'a'.repeat(64) + '"';
	const { button, click, query, target, tile } = await showLibrary(items, 'item=site-0', (url, init) => {
		if (init?.method === 'PUT') return gate.promise.then(() => Response.json({ message: '저장 오류' }, { status: 503 }));
		if (url === '/api/library') return Response.json({
			items, reasons: { v: 1, like: [], dislike: [] }, sets: [], statements: [], statementTags: [], writable: true,
			fileTags: items.map(({ id }) => ({ path: 'items/' + id, tag: listed }))
		});
		return undefined;
	});
	const mark = () => part(target, '[aria-labelledby="library-mark-heading"]');
	await click('싫어요', mark());
	await click('평가 저장');
	await click('다음 항목');
	expect(button('좋아요', mark()).disabled).toBe(false);
	await click('좋아요', mark());
	expect(target.textContent).toContain('항목 2 / 3 · 저장 중 1개 · 저장 전 1개');
	expect(showFailure).not.toHaveBeenCalled();
	gate.resolve();
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	expect(showFailure.mock.lastCall?.[0]).toBe('「첫 화면」의 평가를 저장하지 못했습니다. 저장 오류');
	expect(target.textContent).toContain('저장 안 됨 1개');
	expect(tile('첫 화면').textContent).toContain('싫어요 · 저장 안 됨');
	showFailure.mock.lastCall?.[1]();
	await vi.waitFor(() => { expect(query().item).toBe('site-0'); });
	expect(button('싫어요', mark()).getAttribute('aria-pressed')).toBe('true');
	expect(mark().textContent).toContain('저장 오류');
	expect(clearFailure).toHaveBeenCalledWith('judgment/site-0');
	// 보고 있는 항목의 실패는 판정 칸이 알린다.
	showFailure.mockClear();
	await click('다시 시도', mark());
	await vi.waitFor(() => { expect(mark().textContent).toContain('저장 오류'); });
	expect(showFailure).not.toHaveBeenCalled();
});

it('실패한 참고가 지금 보는 묶음에 없으면, 알림의 「열기」는 묶음을 비우고 그 참고를 연다', async () => {
	showFailure.mockClear();
	const gate = Promise.withResolvers<void>();
	const set = (id: string, item: string) => ({ id, about: [], name: id, members: [{ item }] });
	const { click, go, query, target } = await showLibrary(items, 'set=a&item=site-0', (url, init) => {
		if (init?.method === 'PUT') return gate.promise.then(() => Response.json({ message: '저장 오류' }, { status: 503 }));
		if (url !== '/api/library') return undefined;
		return Response.json({
			items, reasons: { v: 1, like: [], dislike: [] }, sets: [set('a', 'site-0'), set('b', 'site-1')], statements: [], statementTags: [],
			writable: true, fileTags: items.map(({ id }) => ({ path: 'items/' + id, tag: '"' + 'a'.repeat(64) + '"' }))
		});
	});
	const mark = () => part(target, '[aria-labelledby="library-mark-heading"]');
	await click('싫어요', mark());
	await click('평가 저장');
	await go('set=b');
	gate.resolve();
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	showFailure.mock.lastCall?.[1]();
	await vi.waitFor(() => { expect(query()).toEqual({ item: 'site-0' }); });
	expect(mark().textContent).toContain('저장 오류');
});

it('새 항목은 본문의 처음부터 보인다', async () => {
	const { click, target } = await showLibrary(items, 'item=site-0');
	const content = part(target, '.library-detail-content');
	content.scrollTop = 300;
	await click('다음 항목');
	expect(content.scrollTop).toBe(0);
});
