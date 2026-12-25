/** 덱 설정이 바뀌었을 때만 견준 두 판의 원문을 읽어 앞뒤 값을 적는다. */
import { expect, it, vi } from 'vitest';
import type { EditorNames } from './changed-values.wire.ts';
import { loadDeckSettings } from './deck-settings.client.ts';

const names: EditorNames = {
	title: () => '', element: () => ({ name: '', values: '' }), option: (value) => value, entrance: (kind) => kind,
	setting: (key) => ({ canvas: '화면 비율', theme: '테마' })[key] ?? key, ratio: ({ h }) => h === 800 ? '16:10' : '16:9', madeWith: () => '', letters: () => ''
};
const deck = (h: number, theme: string) => Response.json({ title: '발표', canvas: { w: 1280, h }, theme, segments: [] });

const history = (commit: string) => Response.json({ versions: [{ commit, tag: '"' + commit + '"' }], more: null });
const saved = () => ({ '/hub/api/decks/talk/history': history('c1'), '/hub/api/w/new%20look/decks/talk/history': history('c2') });

function load(settings: string[], replies: Record<string, Response>) {
	const request = vi.fn(async (url: string | URL | Request) => replies[String(url)] ?? new Response('', { status: 404 }));
	const values = loadDeckSettings({
		base: '/hub', workspace: 'new look', deck: 'talk', settings, names, request, signal: new AbortController().signal
	});
	return { request, values };
}

it('두 판의 원문에서 앞뒤 값을 읽고 테마는 이름으로 적는다', async () => {
	const { values, request } = load(['canvas', 'theme'], {
		...saved(),
		'/hub/api/decks/talk/history/c1': deck(720, 'plain'), '/hub/api/w/new%20look/decks/talk/history/c2': deck(800, 'ink'),
		'/hub/api/w/new%20look/themes': Response.json({ themes: [{ id: 'plain', name: '담백' }, { id: 'ink', name: '먹' }] })
	});
	expect(await values).toEqual([{ label: '화면 비율', before: '16:9', after: '16:10' }, { label: '테마', before: '담백', after: '먹' }]);
	expect(request).toHaveBeenCalledTimes(5);
});

it('테마가 그대로면 테마 목록을 읽지 않고, 이름을 모르면 id로 적는다', async () => {
	const files = { ...saved(), '/hub/api/decks/talk/history/c1': deck(720, 'plain'), '/hub/api/w/new%20look/decks/talk/history/c2': deck(800, 'ink') };
	const one = load(['canvas'], files);
	expect(await one.values).toEqual([{ label: '화면 비율', before: '16:9', after: '16:10' }]);
	expect(one.request).toHaveBeenCalledTimes(4);
	const again = { ...saved(), '/hub/api/decks/talk/history/c1': deck(720, 'plain'), '/hub/api/w/new%20look/decks/talk/history/c2': deck(800, 'ink') };
	expect(await load(['theme'], again).values).toEqual([{ label: '테마', before: 'plain', after: 'ink' }]);
});

it('원문을 읽지 못하면 바뀐 설정의 이름만 적는다', async () => {
	expect(await load(['canvas', 'theme'], {}).values).toEqual([{ label: '화면 비율', before: null, after: null }, { label: '테마', before: null, after: null }]);
});
