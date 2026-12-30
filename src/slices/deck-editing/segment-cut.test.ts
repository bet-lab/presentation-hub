/** 새 그림이 든 슬라이드의 잘라내기가 그림의 저장을 확인한 뒤에만 원본을 지우는지, 저장되지 않은 그림을 붙이기 전에 알리는지 본다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type JsonObject } from './format.wire.ts';
import { clipSelection, copied } from './segment-cut.client.ts';

const picture = { kind: 'media' as const, label: '그림', description: null, pixels: false };
const words = { kind: 'text' as const, label: '제목', description: null };
const sceneMetas = { scenes: [{
	id: 'poster', version: 1, name: '포스터', kind: 'slide' as const, fields: { title: words, image: picture },
	anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
}] };
const old = 'media:' + 'a'.repeat(64);
const ticket = '3'.repeat(32);
/** 「hello」의 해시. 허브에는 있고 내용 저장소에는 등록되지 않은 템플릿의 그림이다 */
const lent = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';

const stops: (() => void)[] = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const deckOf = (id: string, names: string): DeckJson => ({
	id, v: 1, title: id, theme: 'default', canvas: { w: 1280, h: 720 },
	segments: [...names].map((name, seed) => ({ id: name, scene: 'poster', sceneVersion: 1, seed, props: { title: name, image: old }, beats: [] }))
});

/** 두 탭이 함께 쓰는 허브. 덱마다 마지막으로 저장한 글과 등록된 매체를 갖는다. gate가 있으면 덱을 쓰는 요청이 그 답을 기다린다. */
function hub() {
	const decks = new Map([['one', formatDeck(deckOf('one', 'abc'))], ['two', formatDeck(deckOf('two', 'xy'))]]);
	const stored = new Set([old.slice(6)]);
	const sent: string[] = [];
	const asked: string[] = [];
	let version = 0;
	const state: { gate: Promise<Response | null> | null } = { gate: null };
	const etag = () => '"' + String(version).padStart(64, '0') + '"';
	const request: typeof fetch = async (address, init = {}) => {
		const { pathname, searchParams } = new URL(String(address), 'http://hub.test');
		const id = pathname.split('/')[3] ?? '';
		if (init.method === 'POST') {
			sent.push(new Headers(init.headers).get('x-file-sha256') ?? '');
			return new Response(null, { status: 204, headers: { 'x-deck-media': ticket } });
		}
		if (init.method === 'DELETE') return new Response(null, { status: 204 });
		if (init.method === 'PUT') {
			const refused = await state.gate;
			if (refused) return refused;
			for (const hash of sent) stored.add(hash);
			const body = String(init.body);
			const lost = [...body.matchAll(/media:([0-9a-f]{64})/g)].some(([, hash]) => !stored.has(hash ?? ''));
			if (lost) return Response.json({ message: '등록되지 않은 매체입니다.' }, { status: 409 });
			decks.set(id, body);
			version++;
			return new Response(null, { status: 204, headers: { etag: etag() } });
		}
		if (pathname === '/media/' + lent) return new Response('hello', { headers: { 'content-type': 'image/png' } });
		if (pathname.endsWith('/media')) {
			asked.push(...searchParams.getAll('ref'));
			return Response.json({ missing: searchParams.getAll('ref').filter((hash) => !stored.has(hash)) });
		}
		return new Response(decks.get(id), { headers: { etag: etag(), 'x-deck-writable': '1' } });
	};
	return { decks, stored, asked, state, request };
}

async function tab(server: ReturnType<typeof hub>, id = 'one') {
	const notify = vi.fn();
	const tell = vi.fn();
	const clipped = vi.fn();
	const working = vi.fn();
	const snapshots: EditorSnapshot[] = [];
	const session = createEditorSession({
		id, workspace: undefined, position: null, previews: {}, library: 0, notify, tell,
		generation: { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas },
		publish(value) { snapshots.push(value); }, focus() {}, onposition() {}, request: server.request
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	const root = document.createElement('div');
	const row = root.appendChild(document.createElement('button'));
	const field = root.appendChild(document.createElement('textarea'));
	const button = root.appendChild(document.createElement('button'));
	document.body.append(root);
	row.focus();
	const saving = () => {
		working('start');
		return () => working('stop');
	};
	const unbind = bindEditorKeys(root, session, vi.fn(), () => false, undefined, clipped, undefined, undefined, undefined, saving);
	stops.push(unbind);
	const { actions } = session;
	/** 그 구간의 적은 칸만 바꾼다 */
	const write = (id: string, props: JsonObject) => {
		const row = session.now().segments.find((segment) => segment.id === id);
		return actions.commit({ kind: 'setProps', id, props: { ...row?.props, ...props } });
	};
	const fire = (type: 'copy' | 'cut' | 'paste', text = '') => {
		let held = text;
		const event = new Event(type, { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: { setData: (_: string, value: string) => { held = value; }, getData: () => held } });
		row.dispatchEvent(event);
		return held;
	};
	return {
		session, actions, notify, tell, clipped, working, unbind, field, button, saving, write,
		order: () => session.now().segments.map((segment) => segment.id).join(''),
		images: () => session.now().segments.map((segment) => segment.props.image),
		copy: () => fire('copy'), cut: () => fire('cut'), paste: (text: string) => { fire('paste', text); },
		pick: (segment: string) => actions.choose([segment], { segment, beat: 0 }),
		/** 그 구간에 이 탭에서 고른 새 그림을 넣는다 */
		async photo(segment: string, name = '새 그림') {
			actions.choose([segment], { segment, beat: 0 });
			const file = await actions.media(new File([name], name + '.png'));
			if (!file.ok) throw new Error(file.message);
			expect(write(segment, { image: file.ref })).toBe(true);
			return file.ref;
		},
		saved: () => session.saving.flush()
	};
}

/** 덱을 쓰는 요청을 붙잡고, 놓아 줄 때 답을 정한다. */
function hold(server: ReturnType<typeof hub>) {
	const gate = Promise.withResolvers<Response | null>();
	server.state.gate = gate.promise;
	return (refused: Response | null = null) => {
		server.state.gate = null;
		gate.resolve(refused);
	};
}
const settle = () => new Promise((done) => setTimeout(done, 20));

/** 클립보드에 쓴 글을 차례대로 적는다. 막으면 브라우저가 거절한 것이다 */
function board() {
	const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
	vi.stubGlobal('navigator', { platform: 'MacIntel', onLine: true, clipboard: { writeText } });
	return writeText;
}
const OTHER = '그사이 다른 작업을 해서 슬라이드를 잘라내지 않았습니다. 그림은 저장했으니 다시 잘라내세요.';

describe('새 그림이 든 슬라이드의 잘라내기', () => {
	it('그림을 저장하기 전에는 원본과 클립보드를 그대로 두고, 저장한 뒤에 담고 지운다. 다른 덱에 붙여 저장하면 그림까지 옮겨진다', async () => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		const ref = await one.photo('b');
		const release = hold(server);
		expect(one.cut()).toBe('');
		await settle();
		expect(writeText).not.toHaveBeenCalled();
		expect(one.order()).toBe('abc');
		expect(one.working.mock.calls).toEqual([['start']]);
		writeText.mockImplementationOnce(async () => { expect(one.order()).toBe('abc'); });
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		expect(server.stored.has(ref.slice(6))).toBe(true);
		expect(writeText).toHaveBeenCalledOnce();
		expect(one.actions.current().segment?.id).toBe('c');
		expect(one.working.mock.calls).toEqual([['start'], ['stop']]);
		await vi.waitFor(() => expect(one.clipped).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('1장을 잘라냈습니다.') })));
		one.unbind();
		const two = await tab(server, 'two');
		two.paste(writeText.mock.lastCall?.[0] ?? '');
		expect(two.images()).toEqual([old, ref, old]);
		expect(server.asked).toEqual([]);
		await Promise.all([one.saved(), two.saved()]);
		expect(server.decks.get('one')).not.toContain(ref);
		expect(server.decks.get('two')).toContain(ref);
		expect(one.tell).not.toHaveBeenCalled();
		one.session.step('undo');
		expect(one.order()).toBe('abc');
	});

	it('저장하지 못하면 원본과 클립보드를 그대로 두고 까닭을 알린다', async () => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		await settle();
		release(Response.json({ message: '디스크가 가득 찼습니다.' }, { status: 507 }));
		await vi.waitFor(() => expect(one.tell).toHaveBeenCalledOnce());
		expect(one.tell).toHaveBeenCalledWith(expect.stringMatching(/^그림을 저장하지 못해 슬라이드를 잘라내지 않았습니다\. .+/));
		expect(one.order()).toBe('abc');
		expect(writeText).not.toHaveBeenCalled();
		expect(one.clipped).not.toHaveBeenCalled();
		expect(one.working).toHaveBeenLastCalledWith('stop');
	});

	it('이미 저장된 그림만 쓰면 다른 편집이 저장되기 전이어도 바로 지운다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('a');
		one.pick('b');
		hold(server);
		expect(one.cut()).toContain('"id":"b"');
		expect(one.order()).toBe('ac');
		expect(one.clipped).toHaveBeenCalledOnce();
		expect(one.working).not.toHaveBeenCalled();
	});

	it('저장을 마친 새 그림도 바로 지운다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		await one.saved();
		one.cut();
		expect(one.order()).toBe('ac');
	});

	type Tab = Awaited<ReturnType<typeof tab>>;
	it.each<[string, (one: Tab) => unknown]>([
		['다른 슬라이드를 골랐다', (one) => one.pick('c')],
		['다른 슬라이드에 갔다가 돌아왔다', (one) => { one.pick('c'); one.pick('b'); }],
		['그 슬라이드를 고쳤다', (one) => one.write('b', { title: '고친 글' })],
		['다른 슬라이드를 고쳤다', (one) => one.write('c', { title: '고친 글' })],
		['글을 쓰는 칸으로 갔다', (one) => one.field.focus()],
		['다른 단추로 갔다', (one) => one.button.focus()],
		['다른 탭이나 앱에 갔다가 돌아왔다', () => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); }],
		['대화창을 열었다', () => document.body.appendChild(document.createElement('div')).setAttribute('role', 'dialog')],
		['같은 슬라이드를 복사했다', (one) => one.copy()],
		['글을 골라 복사했다', (one) => one.field.dispatchEvent(new Event('copy', { bubbles: true, cancelable: true }))],
		['에이전트용 주소를 복사했다', () => { copied(); }],
		['이력을 열었다', (one) => one.session.peek({ deck: deckOf('one', 'ab'), commit: 'c', at: 0, difference: null, dropped: 0, blocked: null, unregistered: null })]
	])('기다리는 사이에 %s: 지우지도 담지도 않고 다시 잘라내라고 알린다', async (_, act) => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		await settle();
		act(one);
		release();
		// 그사이 고친 것까지 저장한 뒤에 알린다
		await vi.waitFor(() => expect(one.tell).toHaveBeenCalledExactlyOnceWith(OTHER), { timeout: 5_000 });
		expect(one.order()).toBe('abc');
		expect(writeText).not.toHaveBeenCalled();
		expect(one.clipped).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('잘라냈습니다') }));
		expect(one.working).toHaveBeenLastCalledWith('stop');
	});

	it('기다리는 사이에 다른 파일을 고르고 있었으면 그 파일을 버리지 않는다', async () => {
		board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		one.pick('c');
		const reading = Promise.withResolvers<ArrayBuffer>();
		const file = new File(['다른 그림'], 'c.png');
		vi.spyOn(file, 'arrayBuffer').mockReturnValue(reading.promise);
		const chosen = one.actions.media(file);
		release();
		await vi.waitFor(() => expect(one.tell).toHaveBeenCalledOnce());
		reading.resolve(new TextEncoder().encode('다른 그림').buffer);
		expect(await chosen).toMatchObject({ ok: true });
		expect(one.order()).toBe('abc');
	});

	it('클립보드에 담지 못하면 지우지 않고 알리고, 다시 잘라내면 바로 지운다', async () => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		writeText.mockRejectedValueOnce(new DOMException('초점이 없다', 'NotAllowedError'));
		one.cut();
		await vi.waitFor(() => expect(one.tell).toHaveBeenCalledExactlyOnceWith('클립보드에 담지 못해 슬라이드를 잘라내지 않았습니다. 그림은 저장했으니 다시 잘라내세요.'));
		expect(one.order()).toBe('abc');
		expect(one.clipped).not.toHaveBeenCalled();
		one.cut();
		expect(one.order()).toBe('ac');
	});

	it('클립보드에 담는 사이에 슬라이드를 고쳤으면 지우지 않고 복사만 했다고 알린다', async () => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		writeText.mockImplementationOnce(async () => { one.write('b', { title: '고친 글' }); });
		one.cut();
		await vi.waitFor(() => expect(one.clipped).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ message: '슬라이드 1장을 복사했습니다. 그사이 덱이 바뀌어 삭제하지는 않았습니다.' })
		));
		expect(one.order()).toBe('abc');
	});

	it.each([['그대로', false], ['고친 뒤', true]])('기다리는 동안 같은 슬라이드를 %s 다시 잘라내면 한 번만 담고 지우고 알린다', async (_, fix) => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		if (fix) one.write('b', { title: '고친 글' });
		one.cut();
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		await settle();
		expect(one.order()).toBe('ac');
		expect(writeText).toHaveBeenCalledOnce();
		if (fix) expect(writeText.mock.lastCall?.[0]).toContain('고친 글');
		expect(one.clipped).toHaveBeenCalledOnce();
		expect(one.tell).not.toHaveBeenCalled();
	});

	it('기다리는 동안 탭을 닫으면 아무것도 하지 않는다', async () => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		one.session.dispose();
		release();
		await settle();
		expect(one.working).toHaveBeenLastCalledWith('stop');
		expect(one.tell).not.toHaveBeenCalled();
		expect(one.clipped).not.toHaveBeenCalled();
		expect(writeText).not.toHaveBeenCalled();
		expect(server.decks.get('one')).toContain('"id": "b"');
	});

	it('템플릿을 넣으며 따라온 그림도 등록을 확인한 뒤에 지운다', async () => {
		board();
		const server = hub();
		const one = await tab(server);
		one.actions.commit({ kind: 'insert', scene: 'poster', id: 'new', index: 3, seed: 0, props: { title: '새 슬라이드', image: 'media:' + lent } }, { segment: 'new', beat: 0 });
		const release = hold(server);
		one.cut();
		await settle();
		expect(one.order()).toBe('abcnew');
		release();
		await vi.waitFor(() => expect(one.order()).toBe('abc'));
		expect(server.stored.has(lent)).toBe(true);
	});

	it('메뉴의 잘라내기도 그림을 저장한 뒤에 담고 지운다. 메뉴가 닫히며 초점을 돌려준 것은 다른 작업이 아니다', async () => {
		const writeText = board();
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		const { actions } = one;
		const menu = document.body.appendChild(document.createElement('div'));
		menu.setAttribute('role', 'menu');
		const item = menu.appendChild(document.createElement('button'));
		item.focus();
		const cut = clipSelection({ view: actions.current(), actions }, true, one.saving);
		one.button.focus();
		menu.remove();
		await settle();
		expect(one.order()).toBe('abc');
		expect(writeText).not.toHaveBeenCalled();
		expect(one.working).toHaveBeenCalledExactlyOnceWith('start');
		release();
		expect(await cut).toMatchObject({ message: '슬라이드 1장을 잘라냈습니다. ⌘V로 붙여넣으세요.' });
		expect(one.order()).toBe('ac');
	});
});

describe('저장되지 않은 그림을 다른 덱에 붙이기', () => {
	it('원래 탭이 아직 저장하지 않았으면 붙이지 않고 알리고, 저장한 뒤에는 붙인다', async () => {
		const server = hub();
		const one = await tab(server);
		const ref = await one.photo('b');
		const release = hold(server);
		const text = one.copy();
		one.unbind();
		const two = await tab(server, 'two');
		two.paste(text);
		await vi.waitFor(() => expect(two.notify).toHaveBeenCalledExactlyOnceWith(
			'아직 저장되지 않은 그림이나 영상이 1개 있어 붙여넣지 않았습니다. 원래 덱의 저장이 끝난 뒤 다시 붙여넣으세요.'
		));
		expect(two.order()).toBe('xy');
		expect(server.asked).toEqual([ref.slice(6)]);
		release();
		await one.saved();
		two.paste(text);
		await vi.waitFor(() => expect(two.images()).toEqual([old, ref, old]));
	});

	it('복사하고 바로 저장했으면 같은 작업 공간의 다른 덱에 붙인다', async () => {
		const server = hub();
		const one = await tab(server);
		const ref = await one.photo('b');
		const text = one.copy();
		await one.saved();
		one.unbind();
		const two = await tab(server, 'two');
		two.paste(text);
		await vi.waitFor(() => expect(two.images()).toEqual([old, ref, old]));
		expect(server.asked).toEqual([ref.slice(6)]);
	});

	describe('업데이트 전에 연 탭과 주고받기', () => {
		/** 앞 판이 적던 글. 저장되지 않은 매체를 적지 않았다 */
		const legacy = (text: string) => {
			const { source, ...clip } = JSON.parse(text.split('\n')[1] ?? '');
			return text.split('\n')[0] + '\n' + JSON.stringify({ ...clip, origin: source.origin, workspace: source.workspace });
		};
		const outer = (text: string) => JSON.parse(text.split('\n')[1] ?? '');

		it('앞 판의 탭이 담은 글은 저장된 것으로 보지 않고 서버에 물어, 없으면 붙이지 않는다', async () => {
			const server = hub();
			const one = await tab(server);
			const ref = await one.photo('b');
			const text = legacy(one.copy());
			one.unbind();
			const two = await tab(server, 'two');
			two.paste(text);
			await vi.waitFor(() => expect(two.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('아직 저장되지 않은 그림이나 영상이 1개')));
			expect(two.order()).toBe('xy');
			expect(server.asked).toEqual([ref.slice(6)]);
			await one.saved();
			two.paste(text);
			await vi.waitFor(() => expect(two.images()).toEqual([old, ref, old]));
		});

		it('저장되지 않은 그림이 있으면 앞 판의 탭이 같은 작업 공간으로 보지 않게 하고, 모두 저장됐으면 묻지 않게 한다', async () => {
			const server = hub();
			const one = await tab(server);
			const ref = await one.photo('b');
			const waiting = outer(one.copy());
			expect(waiting).not.toHaveProperty('origin');
			expect(waiting).not.toHaveProperty('workspace');
			expect(waiting.source).toEqual({ origin: location.origin, workspace: null, unsaved: [ref] });
			await one.saved();
			expect(outer(one.copy())).toMatchObject({ origin: location.origin, workspace: null, source: { origin: location.origin, workspace: null, unsaved: [] } });
		});
	});

	it('이미 저장된 그림만 쓰면 묻지 않고 바로 붙인다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('a');
		one.pick('b');
		const text = one.copy();
		one.unbind();
		const two = await tab(server, 'two');
		two.paste(text);
		expect(two.images()).toHaveLength(3);
		expect(server.asked).toEqual([]);
	});
});
