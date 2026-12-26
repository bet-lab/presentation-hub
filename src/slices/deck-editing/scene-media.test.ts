// @vitest-environment node
/** 장면을 넣은 뒤의 저장이 내용 저장소에 없는 보기의 매체를 함께 싣는지 본다. */
import { expect, it } from 'vitest';
import { createEditorSession } from './editor-session.client.ts';
import type { DeckJson } from './format.wire.ts';
import { createDeckMedia } from './media.client.ts';
import { createSceneMedia } from './scene-media.client.ts';

const tag = (letter: string) => '"' + letter.repeat(64) + '"';
const ticket = '3'.repeat(32);
/** 「hello」의 해시. 서버가 준 바이트로 다시 계산한 참조와 맞아야 한다 */
const lent = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
const known = 'a'.repeat(64);
const deck: DeckJson = { v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] };

const picture = { kind: 'media' as const, label: '그림', description: null, pixels: false };
const words = { kind: 'text' as const, label: '제목', description: null };
const scenes = [['pair', { left: picture, right: picture }], ['poster', { image: picture }], ['note', { title: words }]] as const;
const sceneMetas = { scenes: scenes.map(([id, fields]) => ({
	id, name: id, kind: 'slide' as const, version: 1, fields: { ...fields }, anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
})) };

/** 구간이 없는 덱을 연다. 허브는 lent의 바이트를 가졌고, 내용 저장소에는 known만 등록되어 있다. */
async function open(lacks: (hashes: string[]) => Response = (hashes) => Response.json({ missing: hashes.filter((hash) => hash === lent) })) {
	const calls: { method: string; url: string; init: RequestInit }[] = [];
	const session = createEditorSession({
		id: deck.id, workspace: undefined, position: null, previews: {}, library: 0,
		generation: { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas },
		publish() {}, focus() {}, notify() {}, onposition() {},
		request: async (address, init = {}) => {
			const { pathname, searchParams } = new URL(String(address), 'http://hub.test');
			const method = init.method ?? 'GET';
			calls.push({ method, url: pathname, init });
			if (method === 'POST') return new Response(null, { status: 204, headers: { 'x-deck-media': ticket } });
			if (method === 'PUT') return new Response(null, { status: 204, headers: { etag: tag('b') } });
			if (pathname === '/media/' + lent) return new Response('hello', { headers: { 'content-type': 'image/png' } });
			if (pathname.endsWith('/media')) return lacks(searchParams.getAll('ref'));
			return Response.json(deck, { headers: { etag: tag('a'), 'x-deck-writable': '1' } });
		}
	});
	await session.saving.refresh();
	const insert = (scene: string, props: Record<string, string>) =>
		session.actions.commit({ kind: 'insert', scene, id: scene, index: 0, seed: 0, props });
	return { session, calls, insert, steps: () => calls.slice(1).map(({ method, url }) => method + ' ' + url) };
}

it('넣은 장면의 그림이 내용 저장소에 없으면 허브에서 받아 덱과 함께 등록하고, 한 번 등록한 뒤에는 덱만 보낸다', async () => {
	const { session, calls, insert, steps } = await open();
	try {
		expect(insert('pair', { left: 'media:' + lent, right: 'media:' + known })).toBe(true);
		await session.saving.flush();
		expect(steps()).toEqual(['GET /api/decks/book/media', 'GET /media/' + lent, 'POST /api/decks/book/media', 'PUT /api/decks/book']);
		const sent = new Headers(calls[3].init.headers);
		expect(sent.get('x-file-sha256')).toBe(lent);
		expect(new Headers(calls[4].init.headers).get('x-deck-media')).toBe(ticket);
		expect(insert('poster', { image: 'media:' + known })).toBe(true);
		await session.saving.flush();
		expect(steps().slice(4)).toEqual(['GET /api/decks/book/media', 'PUT /api/decks/book']);
	} finally {
		session.dispose();
	}
});

it('허브에서 받은 매체는 저장에 싣기만 하고, 무대가 그리던 주소를 이 탭의 파일로 바꾸지 않는다', async () => {
	const ref = 'media:' + lent;
	const segments = [{ props: { clip: ref } }];
	const during: unknown[] = [];
	const send: typeof fetch = async (address, init) => {
		const url = String(address);
		if (init?.method === 'POST') return new Response(null, { status: 204, headers: { 'x-deck-media': ticket } });
		if (init?.method === 'PUT') {
			const file = media.unsent(ref);
			during.push([...media.unsaved(segments).keys()], file && file.type);
			return new Response(null, { status: 204, headers: { etag: tag('b') } });
		}
		return url === '/media/' + lent ? new Response('hello', { headers: { 'content-type': 'video/mp4' } }) : Response.json({ missing: [lent] });
	};
	const media = createDeckMedia(send);
	const sceneMedia = createSceneMedia(media, send);
	sceneMedia.inserted({ clip: ref });
	const saved = await sceneMedia.request('/api/decks/book', { method: 'PUT', headers: { 'if-match': tag('a') }, body: JSON.stringify({ ...deck, segments }) });
	expect(saved.status).toBe(204);
	expect(during).toEqual([[], 'video/mp4']);
	expect(media.unsent(ref)).toBe(false);
	media.dispose();
});

it('매체가 있는지 확인하지 못하면 덱만 보내 서버의 답을 따르고, 매체가 없는 장면은 묻지 않는다', async () => {
	const { session, insert, steps } = await open(() => new Response(null, { status: 503 }));
	try {
		insert('note', { title: '글만 있는 장면' });
		await session.saving.flush();
		expect(steps()).toEqual(['PUT /api/decks/book']);
		insert('poster', { image: 'media:' + lent });
		await session.saving.flush();
		expect(steps().slice(1)).toEqual(['GET /api/decks/book/media', 'PUT /api/decks/book']);
	} finally {
		session.dispose();
	}
});
