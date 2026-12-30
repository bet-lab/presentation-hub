/** 새 그림이 든 슬라이드의 잘라내기가 그림의 저장을 확인한 뒤에만 원본을 지우는지, 저장되지 않은 그림을 붙이기 전에 알리는지 본다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type JsonObject } from './format.wire.ts';
import { clipSelection } from './segment-cut.client.ts';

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
	const clipped = vi.fn();
	const working = vi.fn();
	const snapshots: EditorSnapshot[] = [];
	const session = createEditorSession({
		id, workspace: undefined, position: null, previews: {}, library: 0, notify,
		generation: { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas },
		publish(value) { snapshots.push(value); }, focus() {}, onposition() {}, request: server.request
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	const root = document.createElement('div');
	const row = root.appendChild(document.createElement('button'));
	const field = root.appendChild(document.createElement('textarea'));
	document.body.append(root);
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
		session, actions, notify, clipped, working, unbind, field, saving, write,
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
/** 다른 탭이 그때 클립보드에 담았다는 알림이 왔다 */
const heard = (from: number, to = from) => window.dispatchEvent(new CustomEvent('hub-clipboard', { detail: { from, to } }));
const settle = () => new Promise((done) => setTimeout(done, 20));

describe('새 그림이 든 슬라이드의 잘라내기', () => {
	it('그림을 저장한 뒤에 원본을 지우고, 다른 덱에 붙여 저장하면 그림까지 옮겨진다', async () => {
		const server = hub();
		const one = await tab(server);
		const ref = await one.photo('b');
		const release = hold(server);
		const text = one.cut();
		await settle();
		expect(one.order()).toBe('abc');
		expect(one.working.mock.calls).toEqual([['start']]);
		expect(one.clipped).not.toHaveBeenCalled();
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		expect(one.actions.current().segment?.id).toBe('c');
		expect(one.working.mock.calls).toEqual([['start'], ['stop']]);
		expect(one.clipped).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('1장을 잘라냈습니다.') }));
		one.unbind();
		const two = await tab(server, 'two');
		two.paste(text);
		await vi.waitFor(() => expect(two.images()).toEqual([old, ref, old]));
		await Promise.all([one.saved(), two.saved()]);
		expect(server.decks.get('one')).not.toContain(ref);
		expect(server.decks.get('two')).toContain(ref);
		expect(one.notify).not.toHaveBeenCalled();
		expect(two.notify).not.toHaveBeenCalled();
		one.session.step('undo');
		expect(one.order()).toBe('abc');
	});

	it('저장하지 못하면 원본을 지우지 않고 까닭을 알린다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		await settle();
		release(Response.json({ message: '디스크가 가득 찼습니다.' }, { status: 507 }));
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledOnce());
		expect(one.notify).toHaveBeenCalledWith(expect.stringMatching(/^새로 넣은 그림이나 영상을 저장하지 못해 슬라이드를 삭제하지 않았습니다\. .+/));
		expect(one.order()).toBe('abc');
		expect(one.clipped).not.toHaveBeenCalled();
		expect(one.working).toHaveBeenLastCalledWith('stop');
	});

	it('이미 저장된 그림만 쓰면 다른 편집이 저장되기 전이어도 바로 지운다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('a');
		one.pick('b');
		hold(server);
		one.cut();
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

	it('같은 탭에서는 기다리지 않고 붙이고, 원본은 저장한 뒤에 한 번만 지운다', async () => {
		const server = hub();
		const one = await tab(server);
		const ref = await one.photo('b');
		const release = hold(server);
		const text = one.cut();
		one.pick('c');
		one.paste(text);
		expect(one.images()).toEqual([old, ref, old, ref]);
		const pasted = one.actions.current().segment?.id ?? '';
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac' + pasted));
		expect(one.actions.current().segment?.id).toBe(pasted);
		expect(server.asked).toEqual([]);
	});

	it('기다리는 동안 다른 슬라이드로 갔으면 처음 자른 것만 지우고, 고른 것과 고르던 파일을 둔다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		one.pick('c');
		one.field.focus();
		const reading = Promise.withResolvers<ArrayBuffer>();
		const file = new File(['다른 그림'], 'c.png');
		vi.spyOn(file, 'arrayBuffer').mockReturnValue(reading.promise);
		const chosen = one.actions.media(file);
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		expect(one.actions.current().segment?.id).toBe('c');
		expect(document.activeElement).toBe(one.field);
		reading.resolve(new TextEncoder().encode('다른 그림').buffer);
		expect(await chosen).toMatchObject({ ok: true });
	});

	it('기다리는 동안 그 슬라이드를 고쳤거나 고치는 중이면 지우지 않고 알린다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		let release = hold(server);
		one.cut();
		one.write('b', { title: '고친 글' });
		release();
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledOnce());
		expect(one.notify).toHaveBeenCalledWith('그사이 슬라이드가 바뀌어 삭제하지 않았습니다. 다시 잘라내세요.');
		await one.photo('b', '또 다른 그림');
		release = hold(server);
		one.cut();
		one.field.focus();
		release();
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledTimes(2));
		expect(one.notify).toHaveBeenLastCalledWith('그사이 다른 작업을 시작해 슬라이드를 삭제하지 않았습니다. 다시 잘라내세요.');
		expect(one.order()).toBe('abc');
		expect(one.clipped).not.toHaveBeenCalled();
	});

	it('기다리는 동안 같은 슬라이드를 다시 잘라내도 하나만 지우고 한 번만 알린다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		one.cut();
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		await settle();
		expect(one.order()).toBe('ac');
		expect(one.clipped).toHaveBeenCalledOnce();
		expect(one.notify).not.toHaveBeenCalled();
	});

	it('기다리는 동안 다른 슬라이드를 담았으면 클립보드에 없는 앞의 것은 지우지 않고 알린다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		one.pick('c');
		one.cut();
		expect(one.order()).toBe('ab');
		release();
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledExactlyOnceWith('그사이 클립보드에 다른 것을 담아 앞서 잘라내려던 슬라이드는 삭제하지 않았습니다. 다시 잘라내세요.'));
		expect(one.order()).toBe('ab');
		expect(one.clipped).toHaveBeenCalledOnce();
	});

	it('기다리는 동안 다른 탭이나 다른 단추가 클립보드를 바꿨으면, 그 전에 거듭 잘라냈어도 지우지 않고 알린다', async () => {
		vi.stubGlobal('navigator', { platform: 'MacIntel', onLine: true, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		one.cut();
		heard(Date.now());
		release();
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledWith('그사이 클립보드에 다른 것을 담아 앞서 잘라내려던 슬라이드는 삭제하지 않았습니다. 다시 잘라내세요.'));
		await settle();
		expect(one.order()).toBe('abc');
		expect(one.clipped).not.toHaveBeenCalled();
		one.cut();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
	});

	it('잘라내기 전에 복사했다는 알림이 기다리는 동안 와도 지운다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		heard(Date.now() - 1000);
		release();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		expect(one.clipped).toHaveBeenCalledOnce();
		expect(one.notify).not.toHaveBeenCalled();
	});

	describe('지운 뒤에 늦게 온 복사 알림', () => {
		const kept = '그사이 클립보드에 다른 것을 담아 앞서 잘라내려던 슬라이드는 삭제하지 않았습니다. 다시 잘라내세요.';

		async function removed() {
			const server = hub();
			const one = await tab(server);
			await one.photo('b');
			one.cut();
			const cut = Date.now();
			await vi.waitFor(() => expect(one.order()).toBe('ac'));
			return { one, cut };
		}

		it('잘라낸 뒤 지우기 전에 복사한 것이면 지운 것을 되살리고 잘라냈다는 알림을 걷는다', async () => {
			const { one, cut } = await removed();
			heard(cut);
			expect(one.order()).toBe('abc');
			expect(one.notify).toHaveBeenCalledExactlyOnceWith(kept);
			expect(one.clipped).toHaveBeenLastCalledWith(null);
			heard(cut);
			expect(one.notify).toHaveBeenCalledOnce();
		});

		it('잘라내기 전에 복사한 것이면 그대로 둔다', async () => {
			const { one, cut } = await removed();
			heard(cut - 1000);
			expect(one.order()).toBe('ac');
			expect(one.notify).not.toHaveBeenCalled();
			// 담기 시작한 것은 앞이어도 다 담은 것이 잘라낸 뒤면 클립보드에는 그것이 남는다
			heard(cut - 1000, cut);
			expect(one.order()).toBe('abc');
		});

		it('지운 뒤에 이 탭에서 다른 것을 복사했어도 그 전에 온 것으로 잘못 보지 않는다', async () => {
			const { one, cut } = await removed();
			await new Promise((done) => setTimeout(done, 5));
			one.copy();
			heard(cut);
			expect(one.order()).toBe('abc');
		});

		it('지운 뒤에 복사한 것이면 그대로 둔다', async () => {
			const { one } = await removed();
			heard(Date.now() + 1);
			expect(one.order()).toBe('ac');
			expect(one.notify).not.toHaveBeenCalled();
		});

		it('그사이 덱을 고쳤으면 그 편집을 되돌리지 않고 되살리는 법을 알리고, 사용자가 이미 되돌렸으면 아무것도 하지 않는다', async () => {
			const first = await removed();
			first.one.write('a', { title: '뒤의 편집' });
			heard(first.cut);
			expect(first.one.order()).toBe('ac');
			expect(first.one.notify).toHaveBeenCalledExactlyOnceWith('잘라낸 슬라이드가 클립보드에 남아 있지 않습니다. 필요하면 되돌리기로 되살리세요.');
			first.one.unbind();
			const second = await removed();
			second.one.session.step('undo');
			heard(second.cut);
			expect(second.one.order()).toBe('abc');
			expect(second.one.notify).not.toHaveBeenCalled();
		});
	});

	it.each([['숫자 하나', 7], ['빈 값', null]])('판이 다른 탭이 보내 시각을 읽지 못한 알림(%s)이면 기다리는 동안에는 지우지 않고, 지운 뒤에는 되살린다', async (_, detail) => {
		const tell = () => window.dispatchEvent(new CustomEvent('hub-clipboard', { detail }));
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		one.cut();
		tell();
		release();
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledOnce());
		expect(one.order()).toBe('abc');
		await one.photo('b', '또 다른 그림');
		one.cut();
		await vi.waitFor(() => expect(one.order()).toBe('ac'));
		tell();
		expect(one.order()).toBe('abc');
	});

	it('기다리는 동안 이력을 열었거나 저장이 잠겼으면 지우지 않고, 탭을 닫으면 아무것도 하지 않는다', async () => {
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		let release = hold(server);
		one.cut();
		one.session.peek({ deck: deckOf('one', 'ab'), commit: 'c', at: 0, difference: null, dropped: 0, blocked: null, unregistered: null });
		release();
		await vi.waitFor(() => expect(one.notify).toHaveBeenCalledExactlyOnceWith('이력을 보고 있어 슬라이드를 삭제하지 않았습니다. 지금 덱으로 돌아와 다시 잘라내세요.'));
		one.session.peek(null);
		expect(one.order()).toBe('abc');
		await one.photo('b', '또 다른 그림');
		release = hold(server);
		one.cut();
		one.session.dispose();
		release();
		await settle();
		expect(one.working).toHaveBeenLastCalledWith('stop');
		expect(one.notify).toHaveBeenCalledOnce();
		expect(one.clipped).not.toHaveBeenCalled();
		expect(server.decks.get('one')).toContain('"id": "b"');
	});

	it('템플릿을 넣으며 따라온 그림도 등록을 확인한 뒤에 지운다', async () => {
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

	it('메뉴의 잘라내기도 그림을 저장한 뒤에 지운다', async () => {
		vi.stubGlobal('navigator', { platform: 'MacIntel', onLine: true, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
		const server = hub();
		const one = await tab(server);
		await one.photo('b');
		const release = hold(server);
		const { actions } = one;
		const cut = clipSelection({ view: actions.current(), actions }, true, one.saving);
		await settle();
		expect(one.order()).toBe('abc');
		expect(one.working).toHaveBeenCalledExactlyOnceWith('start');
		release();
		expect(await cut).toMatchObject({ message: '슬라이드 1장을 잘라냈습니다. ⌘V로 붙여넣으세요.' });
		expect(one.order()).toBe('ac');
	});
});

describe('저장되지 않은 그림을 다른 덱에 붙이기', () => {
	it.each(['cut', 'copy'] as const)('원래 탭이 아직 저장하지 않았으면 붙이지 않고 알리고, 저장한 뒤에는 붙인다 (%s)', async (how) => {
		const server = hub();
		const one = await tab(server);
		const ref = await one.photo('b');
		const release = hold(server);
		const text = one[how]();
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
