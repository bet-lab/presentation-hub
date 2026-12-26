/** 이유 목록이 비어 있어도 이유를 적어 판정과 한 번에 저장한다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, part, settle, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const site: LibraryItemJson = { ...fields, id: 'site-day', kind: 'site', title: '첫 화면' };

/** 이유가 하나도 없는 저장소. PUT 의 본문을 모으고, 받아들였으면 다음 조회부터 저장한 값을 준다. */
async function emptyBook(refuse = false) {
	const sent: unknown[] = [];
	let item = site;
	let like: string[] = [];
	const screen = await showLibrary([site], 'item=site-day', (url, init) => {
		if (init?.method === 'PUT') {
			const patch = JSON.parse(String(init.body));
			sent.push(patch);
			if (refuse) return Response.json({ message: '저장하지 못했습니다.' }, { status: 500 });
			item = { ...item, marks: { ...item.marks, ...patch.marks } };
			like = [...like, ...patch.newReasons ?? []];
			return new Response(null, { status: 204 });
		}
		const headers = { etag: `"${sent.length}"` };
		if (url.endsWith('/items/site-day')) return Response.json(item, { headers });
		return Response.json({
			items: [item], reasons: { v: 1, like, dislike: [] }, sets: [], statements: [], statementTags: [], writable: true
		}, { headers });
	});
	const mark = () => part(screen.target, '[aria-labelledby="library-mark-heading"]');
	const field = () => part<HTMLInputElement>(mark(), '[aria-label="새 이유"]');
	/** 접힌 칸을 열어 글을 적고 칸을 떠난다. 엔터를 눌러도 브라우저는 change 를 먼저 보낸다. */
	async function write(text: string) {
		if (!mark().querySelector('[aria-label="새 이유"]')) await screen.click('이유 추가', mark());
		field().value = text;
		field().dispatchEvent(new Event('input', { bubbles: true }));
		field().dispatchEvent(new Event('change', { bubbles: true }));
		await settle();
	}
	return { ...screen, sent, mark, field, write };
}

it('글을 적는 칸은 메모 하나만 보이고, 새 이유는 「이유 추가」를 눌렀을 때만 적는다', async () => {
	const { mark, click, field, button } = await emptyBook();
	const fields = () => [...mark().querySelectorAll('input, textarea')].map((one) => one.getAttribute('placeholder'));
	await click('좋아요', mark());
	expect(fields()).toEqual(['왜 좋은지, 싫은지']);
	expect(mark().textContent).not.toContain('고를 이유가 아직 없습니다');
	await click('이유 추가', mark());
	expect(document.activeElement).toBe(field());
	field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	await settle();
	expect(fields()).toEqual(['왜 좋은지, 싫은지']);
	expect(document.activeElement).toBe(button('이유 추가', mark()));
	// 판정을 거두었다가 다시 해도 접힌 채다.
	await click('이유 추가', mark());
	await click('좋아요', mark());
	await click('싫어요', mark());
	expect(fields()).toEqual(['왜 좋은지, 싫은지']);
});

it('적은 이유를 고른 채 판정과 한 번에 저장한다', async () => {
	const { mark, click, write, field, button, sent } = await emptyBook();
	await click('좋아요', mark());
	await write('  첫인상이  또렷함 ');
	expect(field().value).toBe('');
	expect(button('첫인상이 또렷함', mark()).getAttribute('aria-pressed')).toBe('true');
	await click('판정 저장');
	await settle();
	expect(sent).toEqual([{ marks: { like: true, reasons: ['첫인상이 또렷함'] }, newReasons: ['첫인상이 또렷함'] }]);
	expect(mark().textContent).toContain('저장됨');

	// 목록에 든 낱말은 다시 적어도 새 이유로 보내지 않는다.
	await click('첫인상이 또렷함', mark());
	await click('판정 저장');
	await settle();
	await write('첫인상이 또렷함');
	await click('판정 저장');
	expect(sent.slice(1)).toEqual([{ marks: { reasons: [] } }, { marks: { reasons: ['첫인상이 또렷함'] } }]);
});

it('저장에 실패해도 적은 이유는 고른 채 남고, 다시 누르면 목록에서도 빠진다', async () => {
	const { mark, click, write, button } = await emptyBook(true);
	await click('좋아요', mark());
	await write('첫인상');
	await click('판정 저장');
	await settle();
	expect(button('첫인상', mark()).getAttribute('aria-pressed')).toBe('true');
	await click('첫인상', mark());
	expect(mark().textContent).not.toContain('첫인상');
});
