/** 저장하지 않은 판정은 목록에서도 저장된 판정과 다르게 보인다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

it('판정을 고르면 타일에 저장 전이라고 적고, 저장하면 저장된 판정만 남고, 실패하면 저장 안 됨을 적는다', async () => {
	const items: LibraryItemJson[] = ['첫 화면', '다음 화면'].map((title, i) => ({ ...fields, id: 'site-' + i, kind: 'site', title }));
	let refuse = false;
	const { click, target, tile } = await showLibrary(items, 'item=site-0', (_, init) => {
		if (init?.method !== 'PUT') return undefined;
		if (refuse) return Response.json({ message: '저장 오류' }, { status: 503 });
		items[0] = { ...items[0], marks: { like: true } };
		return new Response(null, { status: 204 });
	});
	const mark = () => part(target, '[aria-labelledby="library-mark-heading"]');
	await click('좋아요', mark());
	expect(tile('첫 화면').textContent).toContain('좋아요 · 저장 전');
	expect(target.textContent).toContain('항목 1 / 2 · 저장 전 1개');
	// 다른 항목으로 넘겨도 타일은 초안이 남았다고 알린다.
	await click('다음 항목');
	expect(tile('첫 화면').textContent).toContain('좋아요 · 저장 전');
	expect(tile('다음 화면').textContent).not.toContain('저장');
	await click('이전 항목');
	await click('평가 저장');
	await vi.waitFor(() => { expect(tile('첫 화면').textContent).not.toContain('저장'); });
	expect(tile('첫 화면').textContent).toContain('좋아요');
	expect(target.textContent).not.toContain('저장 전 1개');

	refuse = true;
	await click('싫어요', mark());
	await click('평가 저장');
	await vi.waitFor(() => { expect(tile('첫 화면').textContent).toContain('싫어요 · 저장 안 됨'); });
});
