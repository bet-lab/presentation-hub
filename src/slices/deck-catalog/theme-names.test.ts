import { afterEach, expect, it, vi } from 'vitest';
import { listedThemes, loadThemes, themeName } from './theme-names.svelte.ts';
import { startingTheme, themeOptions } from './theme-names.wire.ts';

const fetch = vi.fn<typeof globalThis.fetch>();
vi.stubGlobal('fetch', fetch);
afterEach(() => { fetch.mockReset(); });

const listing = (...themes: { id: string; name: string; status: string }[]) => Response.json({ themes, reasons: {} });

it('테마를 이름으로 부른다. 읽기 전에는 비워 두고, 목록에 없거나 이름이 없으면 id 로 부른다', async () => {
	const url = '/api/themes?names';
	expect(themeName(url, 'day')).toBe('');
	fetch.mockResolvedValueOnce(listing({ id: 'day', name: '낮', status: 'adopted' }, { id: 'plain', name: ' ', status: 'candidate' }));
	loadThemes(url);
	await expect.poll(() => themeName(url, 'day')).toBe('낮');
	expect([themeName(url, 'plain'), themeName(url, 'gone')]).toEqual(['plain', 'gone']);
	expect(listedThemes(url).map(({ status }) => status)).toEqual(['adopted', 'candidate']);
});

it('이름이 같은 두 테마는 id 를 함께 적어 가른다', async () => {
	const url = '/api/themes?same';
	fetch.mockResolvedValueOnce(listing(...['a', 'b'].map((id) => ({ id, name: '낮', status: 'adopted' })), { id: 'c', name: '밤', status: 'adopted' }));
	loadThemes(url);
	await expect.poll(() => ['a', 'b', 'c'].map((id) => themeName(url, id))).toEqual(['낮 (a)', '낮 (b)', '밤']);
});

it('읽지 못하면 id 로 부르고, 한 번 읽은 이름은 다음 조회가 실패해도 남는다', async () => {
	const url = '/api/themes?failed';
	fetch.mockRejectedValueOnce(new TypeError('network'));
	loadThemes(url);
	await expect.poll(() => themeName(url, 'day')).toBe('day');
	fetch.mockResolvedValueOnce(listing({ id: 'day', name: '낮', status: 'adopted' }));
	loadThemes(url);
	await expect.poll(() => themeName(url, 'day')).toBe('낮');
	fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
	loadThemes(url);
	await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
	await new Promise((resolve) => setTimeout(resolve));
	expect(themeName(url, 'day')).toBe('낮');
});

it('화면을 떠나 그만둔 조회는 이름을 바꾸지 않는다', async () => {
	const url = '/api/themes?left';
	const answer = Promise.withResolvers<Response>();
	fetch.mockReturnValueOnce(answer.promise);
	loadThemes(url)();
	answer.resolve(listing({ id: 'day', name: '낮', status: 'adopted' }));
	await answer.promise;
	await new Promise((resolve) => setTimeout(resolve));
	expect(themeName(url, 'day')).toBe('');
});

const shelf = [
	{ id: 'draft', name: '초안', status: 'candidate' }, { id: 'old', name: '지난 것', status: 'retired' },
	{ id: 'default', name: '기본', status: 'adopted' }, { id: 'day', name: '낮', status: 'adopted' }
];

it('새 덱에서는 쓰는 테마와 후보만 고르고, 후보는 뒤에 표시를 달아 둔다', () => {
	expect(themeOptions(shelf, 'day')).toEqual([{ id: 'default', name: '기본' }, { id: 'day', name: '낮' }, { id: 'draft', name: '초안 · 후보' }]);
	// 목록을 아직 읽지 못했어도 고른 것은 보인다
	expect(themeOptions([], 'day')).toEqual([{ id: 'day', name: 'day' }]);
	expect(themeOptions(shelf, 'old')[0]).toEqual({ id: 'old', name: '지난 것' });
});

it('새 덱의 테마는 가장 최근에 고친 덱의 것이고, 은퇴했거나 없어졌거나 덱이 없으면 기본 테마다', () => {
	expect(startingTheme('day', shelf)).toBe('day');
	expect(startingTheme('day', [])).toBe('day');
	for (const recent of ['old', 'gone', undefined]) expect(startingTheme(recent, shelf), String(recent)).toBe('default');
});
