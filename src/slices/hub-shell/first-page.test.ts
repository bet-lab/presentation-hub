import { expect, it, vi } from 'vitest';
import { firstPage } from './first-page.server.ts';

const listed = JSON.stringify({ decks: [{ id: 'demo', title: '시연' }] });
const answers = new Map([['/decks.json', listed], ['/w/paper/decks.json', listed], ['/api/w/paper/decks/broken', '{']]);
const ask = vi.fn(async (url: string | URL | Request) => {
	const body = answers.get(String(url));
	return new Response(body, { status: body === undefined ? 404 : 200 });
});
const go = (search: string, workspace: string | null = null) => firstPage({ url: new URL('http://hub.test/' + search), workspace, fetch: ask });

it('편집하던 덱이 여기에도 있으면 그 편집기로, 없으면 덱 목록으로 보낸다', async () => {
	expect(await go('?deck=demo')).toBe('/decks/demo/edit');
	expect(await go('?deck=demo', 'paper')).toBe('/w/paper/decks/demo/edit');
	expect(ask.mock.calls.flat()).toEqual(['/decks.json', '/w/paper/decks.json']);
	expect(await go('?deck=demo&segment=chart&beat=2&scene=title&asset=x', 'paper')).toBe('/w/paper/decks/demo/edit?segment=chart&beat=2');
	expect(await go('?deck=broken', 'paper')).toBe('/w/paper/decks/broken/edit');
	expect(await go('?deck=gone')).toBe('/decks');
	expect(await go('?deck=gone', 'paper')).toBe('/w/paper/decks');
});

it('받은 덱이 없거나 덱의 이름이 아니면 묻지 않고 덱 목록으로 보낸다', async () => {
	ask.mockClear();
	for (const search of ['', '?deck=', '?deck=../w/paper', '?deck=//hub.test', '?deck=Demo']) expect(await go(search), search).toBe('/decks');
	expect(ask).not.toHaveBeenCalled();
});
