// @vitest-environment node
/** 표준 File과 Web Crypto를 제공하는 환경에서 탭의 저장·미확인 입력·이력 동작을 연결한다. */
import { expect, it } from 'vitest';
import { edit, redo, startHistory, undo } from './edit.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import { createDeckMedia, pendingFiles } from './media.client.ts';
import { createDeckSave, type DeckSaveState } from './save.client.ts';

const tag = (n: number) => '"' + n.toString().repeat(64) + '"';
const original: DeckJson = {
	v: 1, id: 'one', title: '처음', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: [{ id: 'a', scene: 'missing', sceneVersion: 1, seed: 0, props: {}, beats: [] }]
};

/** 클라이언트가 만든 HTTP에서 성공 답만 잃거나 파일 전송 중 다음 입력이 오는 경우를 재현한다. */
function open() {
	const started = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	let text = formatDeck(original);
	let index = 0;
	const uploads: string[] = [];
	const writes: string[] = [];
	const states: DeckSaveState[] = [];
	const media = createDeckMedia(async (address, options) => {
		if (options?.method === 'POST') {
			uploads.push(String(address));
			started.resolve();
			await resume.promise;
			return new Response(null, { status: 204, headers: { 'x-deck-media': 'f'.repeat(32) } });
		}
		if (options?.method === 'DELETE') return new Response(null, { status: 204 });
		if (options?.method === 'PUT' && typeof options.body === 'string') {
			if (new Headers(options.headers).get('if-match') !== tag(index)) return new Response(null, { status: 412 });
			writes.push(options.body);
			text = options.body;
			if (++index === 1) throw new Error('첫 저장 답이 끊겼습니다.');
			return new Response(null, { status: 204, headers: { etag: tag(index) } });
		}
		return new Response(text, { headers: { etag: tag(index), 'x-deck-writable': '1' } });
	});
	const saving = createDeckSave({
		id: original.id, workspace: 'draft', request: media.request,
		replace: () => {}, publish: (state) => states.push(state), after: () => () => {},
		parse: (raw) => JSON.parse(raw), format: formatDeck
	});
	return { started, resume, uploads, writes, states, media, saving };
}

it('파일 선택을 취소하거나 전송 중 덱을 닫으면 뒤늦은 PUT이 없다', async () => {
	const { media, saving, started, resume, writes } = open();
	const file = new File(['hello'], 'photo');
	await saving.refresh();
	expect((await media.select(new File(['x'], '../file'))).ok).toBe(false);
	expect((await media.select(new File([], 'empty'))).ok).toBe(false);
	const controller = new AbortController();
	const pending = media.select(file, controller.signal);
	controller.abort();
	expect((await pending).ok).toBe(false);
	const selected = await media.select(file);
	if (!selected.ok) throw new Error(selected.message);
	expect(selected.ref).toBe('media:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
	saving.confirm('setProps', { ...original, segments: [{ ...original.segments[0], props: { image: selected.ref } }] });
	const savingNow = saving.flush();
	await started.promise;
	saving.dispose();
	media.dispose();
	resume.resolve();
	await savingNow;
	expect(writes).toEqual([]);
	expect((await media.select(file)).ok).toBe(false);
});

it('비었거나 100 MiB를 넘는 파일은 읽기 전에 까닭과 할 일을 알리고 덱에 담지 않는다', async () => {
	const { media } = open();
	const sized = (size: number) => Object.defineProperty(new File(['x'], 'talk.mov'), 'size', { value: size });
	expect(await media.select(sized(104_857_600))).toMatchObject({ ok: true });
	for (const [size, words] of [[0, '비어'], [104_857_601, '100 MiB까지'], [104_857_601, '줄여 다시 내보내고']] as const) {
		expect(await media.select(sized(size))).toEqual({ ok: false, message: expect.stringContaining(words) });
	}
	media.dispose();
});

it('저장 전 취소와 다시 실행, 전송 도중 삭제, 응답 분실 뒤에도 마지막 이력과 판이 맞는다', async () => {
	const { media, saving, started, resume, uploads, writes, states } = open();
	await saving.refresh();
	const selected = await media.select(new File(['1'], 'a'));
	if (!selected.ok) throw new Error(selected.message);
	const scenes = { scenes: [] };
	const first = edit(startHistory(original), { kind: 'setProps', id: 'a', props: { image: selected.ref } }, scenes);
	if (!first.ok) throw new Error(JSON.stringify(first.errors));
	const back = undo(first.history, scenes);
	if (!back.ok) throw new Error(JSON.stringify(back.errors));
	expect(saving.confirm('setProps', first.history.deck)).toBe(true);
	expect(saving.confirm('undo', back.history.deck)).toBe(true);
	await saving.flush();
	expect(uploads).toEqual([]);
	expect(writes).toEqual([]);
	const again = redo(back.history, scenes);
	if (!again.ok) throw new Error(JSON.stringify(again.errors));
	saving.confirm('redo', again.history.deck);
	const pending = saving.flush();
	await started.promise;
	const removed = edit(again.history, { kind: 'remove', ids: ['a'] }, scenes);
	if (!removed.ok) throw new Error(JSON.stringify(removed.errors));
	saving.confirm('remove', removed.history.deck);
	resume.resolve();
	await pending;
	expect(states.at(-1)).toMatchObject({ pending: 1, conflict: null, error: null });
	await saving.flush();
	expect(uploads).toEqual(['/api/w/draft/decks/one/media']);
	expect(writes).toEqual([formatDeck(first.history.deck), formatDeck(removed.history.deck)]);
	expect(saving.savedTag).toBe(tag(2));
	expect(states.at(-1)).toMatchObject({ pending: 0, label: '저장됨' });
	saving.dispose();
	media.dispose();
});

it('목록과 객체가 섞인 구간에서 마지막 props의 파일만 해시마다 한 번 보낸다', () => {
	const refs = ['a', 'b', 'c'].map((letter) => 'media:' + letter.repeat(64));
	const files = new Map(refs.map((key) => [key, new File([key], 'test')]));
	let seed = 17;
	for (let i = 0; i < 100; i++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const present = refs.filter((_, bit) => seed & (1 << bit));
		const props = { [refs[0]]: '글', list: present.map((ref) => [{ src: ref }, [ref]]) };
		const deck = { title: refs[2], segments: [{ notes: refs[1], props }] };
		expect([...pendingFiles(JSON.stringify(deck), files).keys()].sort(), 'seed ' + seed).toEqual(present);
	}
});

it('쓰지 않는 버전에만 남은 파일도 덱 파일이 가리키므로 함께 보낸다', () => {
	const [used, kept, gone] = ['a', 'b', 'c'].map((letter) => 'media:' + letter.repeat(64));
	const files = new Map([used, kept, gone].map((key) => [key, new File([key], 'test')]));
	const takes = [{ id: 'one', use: true }, { id: 'two', notes: gone, props: { image: kept } }];
	expect([...pendingFiles(JSON.stringify({ segments: [{ takes }, { props: { image: used } }] }), files).keys()].sort()).toEqual([used, kept]);
});

it('저장하지 않고 발표할 덱에는 허브가 아직 내주지 않는 파일만 붙이고, 다음 저장에 다시 싣는다', async () => {
	const sent: { url: string; method?: string; file?: string | null; ticket: string | null }[] = [];
	const media = createDeckMedia(async (url, init) => {
		const headers = new Headers(init?.headers);
		sent.push({ url: String(url), method: init?.method, file: headers.get('x-file-sha256'), ticket: headers.get('x-deck-media') });
		if (String(url).endsWith('/media')) return new Response(null, { status: 204, headers: { 'x-deck-media': 'f'.repeat(32) } });
		return init?.method === 'POST' ? Response.json({ copy: 'c'.repeat(64) }, { status: 201 }) : new Response(null, { status: 204, headers: { etag: tag(2) } });
	});
	const photo = await media.select(new File(['hello'], 'photo'));
	const carried = await media.carry(new File(['world'], 'shared'));
	if (!photo.ok || !carried.ok) throw new Error('파일을 고르지 못했다');
	const text = formatDeck({ ...original, segments: [{ ...original.segments[0], props: { image: photo.ref, other: carried.ref } }] });
	const deck = '/api/w/draft/decks/one';
	const headers = { 'if-match': tag(1), 'content-type': 'application/json' };
	const file = photo.ref.slice(6);
	expect((await media.request(deck + '/present', { method: 'POST', body: text, headers })).status).toBe(201);
	expect(sent.splice(0)).toEqual([
		{ url: deck + '/present/media', method: 'POST', file, ticket: null },
		{ url: deck + '/present', method: 'POST', file: null, ticket: 'f'.repeat(32) }
	]);
	expect((await media.request(deck, { method: 'PUT', body: text, headers })).status).toBe(204);
	expect(new Set(sent.map((request) => request.file))).toEqual(new Set([file, carried.ref.slice(6), null]));
});
