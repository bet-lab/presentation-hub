import { expect, it, vi } from 'vitest';
import { firstPage } from './first-page.server.ts';

const held = ['/api/decks/demo', '/api/w/paper/decks/demo'];
const ask = vi.fn(async (url: string | URL | Request) => new Response(null, { status: held.includes(String(url)) ? 200 : 404 }));
const go = (search: string, workspace: string | null = null) => firstPage({ url: new URL('http://hub.test/' + search), workspace, fetch: ask });

it('편집하던 덱이 여기에도 있으면 그 편집기로, 없으면 덱 목록으로 보낸다', async () => {
	expect(await go('?deck=demo')).toBe('/decks/demo/edit');
	expect(await go('?deck=demo', 'paper')).toBe('/w/paper/decks/demo/edit');
	expect(await go('?deck=gone')).toBe('/decks');
	expect(await go('?deck=gone', 'paper')).toBe('/w/paper/decks');
});

it('받은 덱이 없거나 덱의 이름이 아니면 묻지 않고 덱 목록으로 보낸다', async () => {
	ask.mockClear();
	for (const search of ['', '?deck=', '?deck=../w/paper', '?deck=//hub.test', '?deck=Demo']) expect(await go(search), search).toBe('/decks');
	expect(ask).not.toHaveBeenCalled();
});
