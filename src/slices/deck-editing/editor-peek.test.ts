/** 지난 판을 보는 동안의 편집 탭. 보던 판이 저장되거나 이력에 섞이면 실제 덱을 덮으므로, 덱을 바꾸는 길마다 막힌 것을 하나씩 확인한다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditJson } from './edit.client.ts';
import { bindEditorKeys } from './editor-keys.client.ts';
import type { EditorPosition, Peek } from './editor.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import type { PreviewGenerationJson, PreviewMessageJson } from './preview.client.ts';

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, scenes: {},
	sceneMetas: { scenes: [{
		id: 'title', version: 1, name: '제목', kind: 'continuous', fields: { title: { kind: 'text', label: '제목', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: true, variantOf: null
	}] }
};
const segment = (id: string, change: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [{ at: 0.5 }, { at: 1 }], ...change });
const deck = (names: string, change: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'demo', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [...names].map((id) => segment(id)), ...change });
const now = deck('abc');
/** b를 고치기 전이고 c 대신 d가 있던 판 */
const past = deck('abd', { title: '옛 책' });
past.segments[1] = segment('b', { notes: '처음' });
const peek: Peek = { deck: past, commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] };

const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const read = (value = now, digit = 'a') => new Response(formatDeck(value), { headers: { etag: tag(digit), 'x-deck-writable': '1' } });
const saved = (digit: string) => new Response(null, { status: 204, headers: { etag: tag(digit) } });
const stops: (() => void)[] = [];

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

async function tab(position: EditorPosition | null = null, first = now) {
	const responses: (Response | Promise<Response>)[] = [read(first)];
	const requests: { url: string; init: RequestInit }[] = [];
	const snapshots: EditorSnapshot[] = [];
	const onposition = vi.fn();
	const notify = vi.fn();
	const session = createEditorSession({
		id: 'demo', generation, previews: {}, library: 0, position, onposition, focus: vi.fn(), notify,
		publish(value) { snapshots.push(value); },
		request: async (url, init = {}) => {
			requests.push({ url: String(url), init });
			const response = responses.shift();
			if (!response) throw new Error('계획에 없는 요청');
			return response;
		}
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	return {
		...session, requests, responses, onposition, notify,
		get state() { return snapshots[snapshots.length - 1]; },
		get view() { return session.actions.current(); },
		ids: () => session.actions.current().deck.segments.map(({ id }) => id).join(''),
		/** 밖에서 덱이 바뀌었다는 알림 */
		outside(value: DeckJson, digit: string) { responses.push(read(value, digit)); return session.saving.refresh(); },
		writes: () => requests.filter(({ init }) => init.method === 'PUT')
	};
}
type Tab = Awaited<ReturnType<typeof tab>>;

describe('지난 판 보기', () => {
	it('덱과 구간이 그 판의 것이 되고 쓸 수 없으며, 돌아오면 지금 판과 이력이 그대로다', async () => {
		const t = await tab();
		t.actions.commit({ kind: 'setDeck', title: '새 책' });
		const mine = t.view.deck;
		t.peek(peek);
		expect(t.view).toMatchObject({ deck: past, writable: false, readOnly: false, peek: { commit: peek.commit, now: mine } });
		expect(t.state).toMatchObject({ canUndo: false, canRedo: false, save: { writable: true, pending: 1 } });
		t.peek(null);
		expect(t.view).toMatchObject({ deck: mine, writable: true, peek: null });
		expect(t.state.canUndo).toBe(true);
	});

	it('보던 구간이 그 판에도 있으면 보던 자리를, 없으면 그 판에서 처음 바뀐 구간을, 그것도 없으면 가까운 앞 구간을 본다', async () => {
		const t = await tab({ segment: 'b', beat: 1 });
		t.peek(peek, 'd');
		expect(t.view.target).toEqual({ segment: 'b', beat: 1 });
		t.peek(null);
		t.actions.select({ segment: 'c', beat: 0 });
		t.peek(peek, 'd');
		expect(t.view.target).toEqual({ segment: 'd', beat: 2 });
		t.peek(null);
		expect(t.view.segment?.id).toBe('b');
		t.actions.select({ segment: 'c', beat: 0 });
		t.peek(peek, 'gone');
		expect(t.view.segment?.id).toBe('b');
		t.peek({ ...peek, deck: deck('') });
		expect(t.view).toMatchObject({ segment: null, target: null, chosen: [] });
		t.peek(null);
		expect(t.view.segment?.id).toBe('a');
	});

	it('주소는 지금 판의 자리에 머문다. 지난 판에만 있는 구간을 새로 여는 주소로 남기지 않는다', async () => {
		const t = await tab({ segment: 'c', beat: 0 });
		t.peek(peek, 'd');
		t.actions.select({ segment: 'd', beat: 1 });
		expect(t.onposition).not.toHaveBeenCalled();
		t.peek(null);
		expect(t.onposition).toHaveBeenLastCalledWith({ segment: 'b', beat: 2 });
	});

	it('무대는 지난 판의 덱을 그리고, 밖에서 덱이 바뀌어도 보던 판에 머물며, 돌아오면 바뀐 덱이다', async () => {
		const t = await tab();
		const frame = document.createElement('iframe');
		frame.src = generation.player;
		document.body.append(frame);
		const source = frame.contentWindow;
		if (!source) throw new Error('플레이어 창이 없다');
		const messages: PreviewMessageJson[] = [];
		vi.spyOn(source, 'postMessage').mockImplementation((data: PreviewMessageJson) => { messages.push(data); });
		t.connect(frame);
		window.dispatchEvent(new MessageEvent('message', {
			source, origin: location.origin, data: { type: 'preview-ready', generation: generation.id, seq: messages.at(-1)?.seq, document: 'f'.repeat(32) }
		}));
		t.peek(peek);
		expect(messages.at(-1)).toMatchObject({ input: { deck: past } });
		const drawn = messages.length;
		const changed = deck('ac');
		await t.outside(changed, 'b');
		expect(t.view).toMatchObject({ deck: past, peek: { now: changed } });
		expect(messages).toHaveLength(drawn);
		t.peek(null);
		expect(t.view.deck).toEqual(changed);
		expect(messages.at(-1)).toMatchObject({ input: { deck: changed } });
		expect(t.writes()).toHaveLength(0);
	});

	it('장면이 다시 지어져 그 판을 읽을 수 없으면 지금 판으로 돌아오고, 읽을 수 있으면 보던 판에 머문다', async () => {
		const t = await tab();
		t.peek(peek);
		t.responses.push(read());
		await t.update({ generation: { ...generation, id: 'a'.repeat(16) }, previews: {}, library: 0 });
		expect(t.view.peek?.commit).toBe(peek.commit);
		const [meta] = generation.sceneMetas.scenes;
		const renamed = { ...generation, id: 'b'.repeat(16), sceneMetas: { scenes: [{ ...meta, fields: {} }] } };
		t.responses.push(read(deck('')));
		await t.update({ generation: renamed, previews: {}, library: 0 });
		expect(t.view.peek).toBeNull();
	});
});

/** 편집기의 키를 듣는 탭과 목록의 줄들 */
async function keyed() {
	const t = await tab();
	const root = document.createElement('div');
	root.innerHTML = '<ul>' + [...'abcd'].map((id) => `<li data-segment-index><button data-segment-id="${id}"></button></li>`).join('') + '</ul>';
	document.body.append(root);
	const row = root.querySelector('button');
	if (!row) throw new Error('목록의 줄이 없다');
	row.focus();
	const run = vi.fn();
	const leave = vi.fn(() => { t.peek(null); });
	stops.push(bindEditorKeys(root, t, run, undefined, undefined, undefined, undefined, leave));
	const press = (init: KeyboardEventInit) => row.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
	let held = '';
	const clip = (type: 'copy' | 'cut' | 'paste') => {
		const event = new Event(type, { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: { setData: (_: string, text: string) => { held = text; }, getData: () => held } });
		row.dispatchEvent(event);
	};
	return Object.assign(t, { run, leave, press, clip, held: () => held, hold: (text: string) => { held = text; } });
}

describe('지난 판을 보는 동안 막히는 동작', () => {
	const op = { kind: 'setNotes', id: 'a', notes: '새 노트' } as const;
	const untouched = (t: Tab) => {
		expect(t.view.deck).toBe(past);
		expect(t.view.peek?.now).toEqual(now);
		expect(t.state.save.pending).toBe(0);
	};

	it('편집을 확정하지 않는다', async () => {
		const t = await tab();
		t.peek(peek);
		expect(t.actions.commit(op)).toBe(false);
		untouched(t);
	});

	it('끄는 동안의 임시 그림도 그리지 않는다', async () => {
		const t = await tab();
		t.connect(document.body.appendChild(document.createElement('iframe')));
		t.peek(peek);
		expect(t.actions.preview(op)).toBe(false);
		untouched(t);
	});

	it('되돌리기와 다시 실행이 지금 판을 바꾸지 않는다', async () => {
		const t = await tab();
		t.actions.commit(op);
		t.step('undo');
		t.actions.commit(op);
		const mine = t.view.deck;
		t.peek(peek);
		expect([t.step('undo'), t.step('redo')]).toEqual([false, false]);
		t.peek(null);
		expect(t.view.deck).toEqual(mine);
	});

	it('저장과 자동 저장은 보던 판이 아니라 그 전에 고친 지금 판을 보낸다', async () => {
		const t = await tab();
		t.actions.commit(op);
		const mine = t.view.deck;
		t.peek(peek);
		t.responses.push(saved('b'));
		await t.saving.flush();
		expect(t.writes().map(({ init }) => init.body)).toEqual([formatDeck(mine)]);
		await t.saving.flush();
		expect(t.writes()).toHaveLength(1);
	});

	it('파일을 고르지 않는다', async () => {
		const t = await tab();
		t.peek(peek);
		expect(await t.actions.media(new File(['그림'], 'a.png'))).toEqual({ ok: false, message: '지난 판을 보고 있어 파일을 넣지 않았습니다.' });
	});

	it.each([
		['⌘D', { code: 'KeyD', metaKey: true }], ['⌫', { key: 'Backspace' }]
	])('%s로 구간을 복제하거나 지우지 않는다', async (_, key) => {
		const t = await keyed();
		t.peek(peek);
		t.press(key);
		untouched(t);
	});

	it('B로 멈춤점을 더하지 않는다', async () => {
		const t = await keyed();
		t.peek(peek);
		t.press({ code: 'KeyB' });
		expect(t.run).not.toHaveBeenCalled();
	});

	it('⌘X로 자르지 않고 ⌘V로 붙이지 않는다', async () => {
		const t = await keyed();
		t.clip('copy');
		const text = t.held();
		t.peek(peek);
		t.hold('');
		t.clip('cut');
		expect(t.held()).toBe('');
		t.hold(text);
		t.clip('paste');
		untouched(t);
	});

	it('매체를 확인하느라 밀린 붙여넣기는 그사이 지난 판을 열었으면 넣지 않고 까닭을 알린다', async () => {
		const t = await keyed();
		const reply = Promise.withResolvers<Response>();
		t.responses.push(reply.promise);
		t.hold('presentation-hub/segments@1\n' + JSON.stringify({
			deckId: 'other', origin: 'https://other.test', workspace: null, segments: [segment('x', { props: { title: 'media:' + '7'.repeat(64) } })]
		}));
		t.clip('paste');
		await vi.waitFor(() => { expect(t.requests.at(-1)?.url).toContain('/media?'); });
		t.peek(peek);
		reply.resolve(Response.json({ missing: [] }));
		await vi.waitFor(() => { expect(t.notify).toHaveBeenCalledExactlyOnceWith('지난 판을 보고 있어 붙여넣지 않았습니다. 지금 판에서 다시 붙여넣으세요.'); });
		untouched(t);
	});

	it('⌘C는 지난 판의 구간을 담는다. 그 그림이 지금 작업 공간에 없을 수 있어 붙일 때 묻게 허브 주소를 싣지 않는다', async () => {
		const t = await keyed();
		t.peek(peek);
		t.clip('copy');
		const copied = JSON.parse(t.held().split('\n')[1]);
		expect(copied).toMatchObject({ deckId: 'demo', segments: [{ id: 'a' }] });
		expect(copied).not.toHaveProperty('origin');
	});

	it('Esc는 고른 것을 줄이는 대신 지금 판으로 돌아간다', async () => {
		const t = await keyed();
		t.peek(peek);
		t.press({ key: 'Escape' });
		expect(t.leave).toHaveBeenCalledOnce();
		expect(t.view.peek).toBeNull();
		t.press({ key: 'Escape' });
		expect(t.leave).toHaveBeenCalledOnce();
	});
});

describe('보던 판으로 되돌리기', () => {
	it('덱 전체가 그 판이 되고, 한 단계로 저장하며, 취소하면 처음 바이트가 된다', async () => {
		const t = await tab();
		t.peek(peek, 'd');
		const op = { kind: 'restoreDeck', deck: past } as const;
		expect(t.restore(op)).toBe(true);
		expect(t.view).toMatchObject({ deck: past, writable: true, peek: null, segment: { id: 'a' } });
		t.responses.push(saved('b'));
		await t.saving.flush();
		const [put] = t.writes();
		expect(put.init.body).toBe(formatDeck(past));
		expect(new Headers(put.init.headers).get('x-deck-operations')).toBe('restoreDeck');
		expect(t.takeBack(op)).toBe(true);
		expect(formatDeck(t.view.deck)).toBe(formatDeck(now));
		expect(t.state).toMatchObject({ canUndo: false, canRedo: true });
	});

	it('구간 하나만 그 판이 되고 나머지 편집은 남는다', async () => {
		const t = await tab({ segment: 'b', beat: 0 });
		t.actions.commit({ kind: 'setDeck', title: '새 책' });
		t.peek(peek);
		expect(t.restore({ kind: 'restoreSegment', deck: past, id: 'b' })).toBe(true);
		expect(t.view.deck).toEqual({ ...now, title: '새 책', segments: [segment('a'), past.segments[1], segment('c')] });
		expect(t.view.target).toEqual({ segment: 'b', beat: 0 });
	});

	it('보는 동안 밖에서 덱이 바뀌었으면 그때의 지금 판에 대한 한 단계이고, 취소하면 바뀐 덱이다', async () => {
		const t = await tab();
		t.peek(peek);
		const changed = deck('ca');
		await t.outside(changed, 'b');
		const op = { kind: 'restoreDeck', deck: past } as const;
		expect(t.restore(op)).toBe(true);
		t.responses.push(saved('c'));
		await t.saving.flush();
		expect(new Headers(t.writes()[0]?.init.headers).get('if-match')).toBe(tag('b'));
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(changed);
		expect(t.step('undo')).toBe(false);
	});

	it('되돌릴 수 없으면 보던 판에 머물고, 취소는 되돌린 것이 마지막 단계일 때만 한다', async () => {
		const t = await tab();
		t.peek(peek);
		expect(t.restore({ kind: 'restoreSegment', deck: past, id: 'gone' })).toBe(false);
		expect(t.view.peek?.commit).toBe(peek.commit);
		const op = { kind: 'restoreDeck', deck: past } as const;
		t.restore(op);
		t.actions.commit({ kind: 'setNotes', id: 'a', notes: '뒤에 고침' });
		expect(t.takeBack(op)).toBe(false);
		expect(t.view.deck.segments[0]?.notes).toBe('뒤에 고침');
		t.step('undo');
		expect(t.takeBack(op)).toBe(true);
	});

	it('취소를 다른 판을 보면서 눌러도 지금 판으로 돌아와 되돌린 것만 거둔다', async () => {
		const t = await tab();
		t.peek(peek);
		const op = { kind: 'restoreDeck', deck: past } as const;
		t.restore(op);
		t.peek({ ...peek, deck: deck('a') });
		expect(t.takeBack(op)).toBe(true);
		expect(t.view).toMatchObject({ deck: now, peek: null });
	});
});

describe('다른 덱으로 옮긴 것과 섞인 이력', () => {
	const move = { kind: 'remove', ids: ['c'] } satisfies EditJson;
	const send = (t: Tab, digit: string) => t.actions.transfer(move, () => Promise.resolve(tag(digit)));

	it('되돌리기 단계를 더해도 옮긴 연산은 이력에 살아 있고, 차례대로 되돌리면 옮긴 것까지 돌아온다', async () => {
		const t = await tab();
		expect(await send(t, 'b')).toBe('done');
		const moved = t.view.deck;
		t.peek(peek);
		const op = { kind: 'restoreDeck', deck: past } as const;
		t.restore(op);
		expect([t.actions.stands(move), t.actions.stands(op)]).toEqual([true, true]);
		const undone = vi.fn(() => Promise.resolve(tag('a')));
		expect(await t.actions.transfer({ kind: 'undo', to: now }, undone)).toBe('changed');
		expect(undone).not.toHaveBeenCalled();
		t.step('undo');
		expect(t.view.deck).toEqual(moved);
		t.step('undo');
		expect(t.view.deck).toEqual(now);
		expect(t.actions.stands(move)).toBe(false);
		t.actions.forget(move, ['c']);
		expect(t.state.canRedo).toBe(false);
	});

	it('옮기는 답을 기다리는 사이에 지난 판을 열었으면 보던 판에 머물고 이력에만 적는다', async () => {
		const t = await tab({ segment: 'c', beat: 0 });
		const answer = Promise.withResolvers<string>();
		const moving = t.actions.transfer(move, () => answer.promise);
		t.peek(peek, 'd');
		answer.resolve(tag('b'));
		expect(await moving).toBe('done');
		expect(t.view).toMatchObject({ deck: past, target: { segment: 'd' }, peek: { now: { segments: [{ id: 'a' }, { id: 'b' }] } } });
		t.peek(null);
		expect(t.ids()).toBe('ab');
		expect(t.actions.stands(move)).toBe(true);
	});

	it('지난 판을 보면서 옮긴 것을 되돌리면 지금 판으로 돌아와 되돌린다', async () => {
		const t = await tab();
		await send(t, 'b');
		t.peek(peek);
		expect(await t.actions.transfer({ kind: 'undo', to: now }, () => Promise.resolve(tag('a')))).toBe('done');
		expect(t.view).toMatchObject({ deck: now, peek: null });
	});
});
