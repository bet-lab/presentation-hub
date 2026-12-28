/** 참고 상세의 ⋯ 메뉴에서 지우고 되돌린다. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, settle, showLibrary } from './library-screen-harness.svelte.ts';

const { showResult, showFailure } = vi.hoisted(() => ({ showResult: vi.fn(), showFailure: vi.fn() }));
vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult: vi.fn() }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure, clearFailure: vi.fn() }));
beforeEach(() => { showResult.mockReset(); showFailure.mockReset(); });

const picture = media(1);
const day: LibraryItemJson = { ...fields, id: 'site-day', kind: 'site', title: '낮 화면', media: [picture], detail: { captures: [picture] } };
const night: LibraryItemJson = { ...day, id: 'site-night', title: '밤 화면' };
const rain: LibraryItemJson = { ...day, id: 'site-rain', title: '비 화면' };
const commit = 'c'.repeat(40);

type Shelf = { items: LibraryItemJson[]; writable?: boolean; extra?: object; refuse?: string };

/** 목록과 항목 파일이 같은 태그를 준다. */
const tagOf = (id: string) => `"${id.length.toString(16).padStart(64, 'a')}"`;

/** 항목 파일을 태그로 지키는 허브. 지우기는 open이 풀린 뒤에 답한다. */
function hub(shelf: Shelf) {
	const sent: string[] = [];
	const taken = new Map<string, LibraryItemJson>();
	const state = { open: Promise.resolve() };
	return Object.assign(state, {
		sent,
		async reply(url: string, init?: RequestInit): Promise<Response> {
			const id = url.split('/items/')[1];
			if (!id) {
				return Response.json({
					items: shelf.items, reasons: { v: 1, like: ['여백'], dislike: ['가독성'] }, sets: [], statements: [], statementTags: [],
					fileTags: shelf.items.map(({ id }) => ({ path: 'items/' + id, tag: tagOf(id) })), writable: shelf.writable ?? true, ...shelf.extra
				});
			}
			const headers = new Headers(init?.headers);
			if (init?.method === 'DELETE') {
				sent.push(`DELETE ${id} ${headers.get('if-match')} ${headers.get('content-type')}`);
				await state.open;
				if (shelf.refuse) return Response.json({ message: shelf.refuse }, { status: 409 });
				const item = shelf.items.find((entry) => entry.id === id);
				if (item) taken.set(id, item);
				shelf.items = shelf.items.filter((entry) => entry.id !== id);
				return Response.json({ commit });
			}
			if (init?.method === 'POST') {
				sent.push(`POST ${id} ${headers.get('if-none-match')} ${String(init.body)}`);
				const item = taken.get(id);
				if (item) shelf.items = [...shelf.items, item];
				return new Response(null, { status: 201 });
			}
			const item = shelf.items.find((entry) => entry.id === id);
			return item ? Response.json(item, { headers: { etag: tagOf(id) } }) : Response.json({ message: '없습니다.' }, { status: 404 });
		}
	});
}

async function show(shelf: Shelf, query: string) {
	const server = hub(shelf);
	const screen = await showLibrary(shelf.items, query, server.reply);
	await settle();
	const titles = () => [...screen.target.querySelectorAll('button[data-entry]')].map((tile) => tile.getAttribute('data-entry'));
	const heading = () => screen.target.querySelector('#library-detail-title')?.textContent;
	/** 메뉴는 화면 밖에 뜬다. 키보드로 연다. */
	async function menu(title: string) {
		const button = screen.button(title + ' 메뉴');
		button.focus();
		await screen.press('Enter', button);
		await settle();
		return part(document, '[role=menuitem]');
	}
	async function pick(title: string) {
		(await menu(title)).click();
		await settle();
		await settle();
	}
	return { ...screen, server, titles, heading, menu, pick };
}

it('확인 창 없이 바로 빼고 다음 참고로 넘어가며, 되돌리기를 누르면 그 커밋을 지목해 되살린다', async () => {
	const { server, titles, heading, pick, target } = await show({ items: [day, night, rain] }, 'item=site-day');
	const gate = Promise.withResolvers<void>();
	server.open = gate.promise;
	await pick('낮 화면');
	expect(titles()).toEqual(['site-night', 'site-rain']);
	expect(heading()).toBe('밤 화면');
	expect(document.activeElement).toBe(part(target, '[aria-label="밤 화면 메뉴"]'));
	expect(server.sent).toEqual([`DELETE site-day ${tagOf('site-day')} application/octet-stream`]);
	expect(showResult).not.toHaveBeenCalled();
	gate.resolve();
	await expect.poll(() => showResult.mock.lastCall?.[0]).toBe('「낮 화면」 참고를 삭제했습니다.');
	expect(titles()).toEqual(['site-night', 'site-rain']);
	showResult.mock.lastCall?.[1].action.run();
	await expect.poll(() => showResult.mock.lastCall?.[0]).toBe('「낮 화면」 참고를 되돌렸습니다.');
	expect(server.sent.at(-1)).toBe(`POST site-day * {"undelete":"${commit}"}`);
	expect(titles().toSorted()).toEqual(['site-day', 'site-night', 'site-rain']);
	expect(heading()).toBe('밤 화면');
});

it('마지막 참고를 지우면 앞 참고로 가고, 하나뿐이면 상세를 닫고 초점을 화면에 남긴다', async () => {
	const { heading, pick, query, titles } = await show({ items: [day, night] }, 'item=site-night');
	await pick('밤 화면');
	expect(heading()).toBe('낮 화면');
	await pick('낮 화면');
	expect(titles()).toEqual([]);
	expect(query()).toEqual({});
	expect(document.activeElement?.id).toBe('library-search');
});

it('쓰는 곳이 있으면 어디인지 제목으로 적고 보내지 않는다', async () => {
	const extra = { sets: [{ id: 'cover', name: '표지', about: [], members: [{ item: 'site-day' }] }], ...links([{ id: 'ink', name: '먹', sources: [{ item: 'site-day' }] }]) };
	const { server, menu, heading } = await show({ items: [day, night], extra }, 'item=site-day');
	const item = await menu('낮 화면');
	expect(item.getAttribute('aria-disabled')).toBe('true');
	const described = part(document, '[role=menu]').getAttribute('aria-describedby') ?? '';
	expect(document.getElementById(described)?.textContent).toBe('테마 「먹」 · 묶음 「표지」에서 쓰고 있어 삭제할 수 없습니다.');
	item.click();
	await settle();
	expect(server.sent).toEqual([]);
	expect(heading()).toBe('낮 화면');
});

it('서버가 거절하면 목록에 다시 보이고 저장하지 않은 판정도 그대로 둔다', async () => {
	const refuse = '덱 「책」에서 쓰고 있어 삭제하지 않았습니다.';
	const { click, pick, titles, tile } = await show({ items: [day, night], refuse }, 'item=site-day');
	await click('좋아요');
	await pick('낮 화면');
	await expect.poll(() => showFailure.mock.lastCall?.[0]).toBe('「낮 화면」: ' + refuse);
	expect(titles()).toEqual(['site-day', 'site-night']);
	expect(tile('낮 화면').textContent).toContain('저장 전');
	expect(showResult).not.toHaveBeenCalled();
});

it('지우면 저장하지 않은 판정도 거두어 지운 참고의 초안을 묻지 않고, 되돌리면 그 판정이 돌아온다', async () => {
	const { click, pick, target, tile } = await show({ items: [day, night] }, 'item=site-day');
	await click('좋아요');
	await pick('낮 화면');
	await expect.poll(() => showResult.mock.lastCall?.[0]).toBe('「낮 화면」 참고를 삭제했습니다. 이 화면을 떠나기 전에 되돌리면 저장하지 않은 평가도 돌아옵니다.');
	await settle();
	expect(target.querySelector('[data-removed-draft]')).toBeNull();
	expect(target.textContent).not.toContain('저장 전');
	showResult.mock.lastCall?.[1].action.run();
	await expect.poll(() => showResult.mock.lastCall?.[0]).toBe('「낮 화면」 참고를 되돌렸습니다.');
	await settle();
	expect(tile('낮 화면').textContent).toContain('좋아요 · 저장 전');
});

it('읽기 전용이면 메뉴를 열 수 없다', async () => {
	const { button } = await show({ items: [day], writable: false }, 'item=site-day');
	expect(button('낮 화면 메뉴').disabled).toBe(true);
});

/** 서버가 싣는 사용처의 꼴. */
function links(themes: { id: string; name: string; sources: { item: string }[] }[]) {
	return { usage: [], decks: [], themeIssues: [], origins: { themes, tokens: [] }, themes: themes.map(({ id, name }) => ({ id, name, status: 'adopted' })) };
}
