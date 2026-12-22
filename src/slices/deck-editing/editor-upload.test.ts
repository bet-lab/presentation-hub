// @vitest-environment node
import { expect, it } from 'vitest';
import { createEditorSession } from './editor-session.client.ts';
import type { DeckJson } from './format.wire.ts';

it('파일 고르기는 서버에 쓰지 않고 놓은 뒤 확정한 props만 같은 사본에 전송한다', async () => {
	const deck: DeckJson = {
		v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default',
		segments: [{ id: 'a', scene: 'missing', sceneVersion: 1, seed: 0, props: {}, beats: [] }]
	};
	const tag = (n: string) => '"' + n.repeat(64) + '"';
	const ticket = '3'.repeat(32);
	const calls: { url: string; init: RequestInit }[] = [];
	const session = createEditorSession({
		id: deck.id, workspace: 'paper', position: null, previews: {}, library: 0,
		generation: { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [] } },
		publish() {}, focus() {}, notify() {}, onposition() {},
		request: async (url, init = {}) => {
			calls.push({ url: String(url), init });
			if (init.method === 'POST') return new Response(null, { status: 204, headers: { 'x-deck-media': ticket } });
			if (init.method === 'PUT') return new Response(null, { status: 204, headers: { etag: tag('b') } });
			return Response.json(deck, { headers: { etag: tag('a'), 'x-deck-writable': '1' } });
		}
	});
	const { actions, saving } = session;
	try {
		await saving.refresh();
		const first = new AbortController();
		const file = new File(['사진'], '강.png');
		const abandoned = actions.media(file, first.signal);
		first.abort();
		expect((await abandoned).ok).toBe(false);
		const previous = actions.media(file);
		actions.select({ segment: 'a', progress: 0.3 });
		expect((await previous).ok).toBe(false);
		const selection = await actions.media(file);
		if (!selection.ok) throw new Error(selection.message);
		const op = { kind: 'setProps', id: 'a', props: { image: selection.ref } } as const;
		expect(actions.commit(op)).toBe(true);
		expect(session.step('undo')).toBe(true);
		await saving.flush();
		expect(calls).toHaveLength(1);
		expect(session.step('redo')).toBe(true);
		await saving.flush();
		expect(calls.map((call) => call.url)).toEqual([
			'/api/w/paper/decks/book', '/api/w/paper/decks/book/media', '/api/w/paper/decks/book'
		]);
		const headers = new Headers(calls[2].init.headers);
		expect(headers.get('if-match')).toBe(tag('a'));
		expect(headers.get('x-deck-media')).toBe(ticket);
		expect(headers.get('x-deck-operations')).toBe('redo');
		expect(JSON.parse(String(calls[2].init.body)).segments[0].props.image).toBe(selection.ref);
		expect(actions.current().savedTag).toBe(tag('b'));
	} finally {
		session.dispose();
	}
});
