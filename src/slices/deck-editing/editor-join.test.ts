/** 다른 곳의 편집을 얹은 편집 탭. 얹은 뒤에 되돌리기가 그 편집을 지우거나, 보던 구간과 하던 일을 놓치는지 확인한다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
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
/** 대문자는 바깥이 고친 구간이다. id는 소문자다 */
const segment = (letter: string): SegmentJson => ({
	id: letter.toLowerCase(), scene: 'title', sceneVersion: 1, seed: 1, props: { title: letter }, beats: [{ at: 1 }]
});
const deck = (names: string, title = '책'): DeckJson =>
	({ v: 1, id: 'demo', title, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [...names].map(segment) });
/** 구간은 a, b, c, d 그대로이고 제목만 차례로 적은 덱 */
const titled = (titles: string): DeckJson => ({
	...deck('abcd'), segments: ['a', 'b', 'c', 'd'].map((id, at) => ({ ...segment(id), props: { title: titles[at] } }))
});
/** 이력에서 연 지난 판 */
const peek = (past: DeckJson): Peek =>
	({ deck: past, commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] });
const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const read = (value: DeckJson, digit: string) => new Response(formatDeck(value), { headers: { etag: tag(digit), 'x-deck-writable': '1' } });
const saved = (digit: string) => new Response(null, { status: 204, headers: { etag: tag(digit) } });
const stops: (() => void)[] = [];

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

/** 편집 탭에 HTTP 응답을 차례로 주고 저장한 원문과 무대에 전달한 덱을 읽는다. */
async function tab(names = 'abcd', position: EditorPosition | null = { segment: 'c', beat: 0 }) {
	const responses: (Response | Promise<Response>)[] = [read(deck(names), 'a')];
	const requests: RequestInit[] = [];
	const snapshots: EditorSnapshot[] = [];
	const merged = vi.fn();
	const kept = vi.fn();
	const messages: PreviewMessageJson[] = [];
	const session = createEditorSession({
		id: 'demo', generation, previews: {}, library: 0, position, onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(), merged, kept,
		publish(value) { snapshots.push(value); },
		request: async (_, init = {}) => {
			requests.push(init);
			const response = responses.shift();
			if (!response) throw new Error('계획에 없는 요청');
			return response;
		}
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	return {
		...session, responses, requests, merged, kept, messages,
		get state() { return snapshots[snapshots.length - 1]; },
		get view() { return session.actions.current(); },
		/** 구간마다 제목 한 글자 */
		get titles() { return session.actions.current().deck.segments.map(({ props }) => props.title).join(''); },
		write(id: string, title: string) { return session.actions.commit({ kind: 'setProps', id, props: { title } }); },
		/** 밖에서 덱이 바뀌었다는 알림 */
		outside(value: DeckJson, digit: string) { responses.push(read(value, digit)); return session.saving.refresh(); },
		async save(digit: string) { responses.push(saved(digit)); await session.saving.flush(); },
		/** 마지막으로 보낸 덱 */
		get sent(): DeckJson { return JSON.parse(String(requests.findLast(({ method }) => method === 'PUT')?.body)); },
		/** 무대에 연결해 그리라고 보낸 것을 센다 */
		connect() {
			const frame = document.createElement('iframe');
			frame.src = generation.player;
			document.body.append(frame);
			const source = frame.contentWindow;
			if (!source) throw new Error('플레이어 창이 없다');
			vi.spyOn(source, 'postMessage').mockImplementation((data: PreviewMessageJson) => { messages.push(data); });
			session.connect(frame);
			window.dispatchEvent(new MessageEvent('message', {
				source, origin: location.origin,
				data: { type: 'preview-ready', generation: generation.id, seq: messages.at(-1)?.seq, document: 'f'.repeat(32) }
			}));
		}
	};
}

describe('다른 곳의 편집을 얹은 탭', () => {
	it('보던 구간에 닿지 않은 편집이면 무대와 걸어 본 값, 고른 구간을 건드리지 않고 담았다고 알린다', async () => {
		const t = await tab();
		t.connect();
		t.write('c', '내');
		t.actions.choose(['c', 'd']);
		const { revision, target } = t.view;
		expect(t.actions.preview({ kind: 'setProps', id: 'c', props: { title: '걸어 본 글' } })).toBe(true);
		const drawn = t.messages.length;
		await t.outside(deck('Abcd'), 'b');
		expect(t.titles).toBe('Ab내d');
		expect(t.view).toMatchObject({ revision, target, chosen: ['c', 'd'] });
		expect(t.messages).toHaveLength(drawn);
		expect(t.merged.mock.calls).toEqual([['다른 곳에서 고친 1번 슬라이드를 함께 담았습니다.']]);
		expect(t.state).toMatchObject({ canUndo: true, save: { label: '저장 중', pending: 1, conflict: null } });
		await t.save('c');
		expect(t.sent.segments.map(({ props }) => props.title).join('')).toBe('Ab내d');
		expect(t.state.save.label).toBe('저장됨');
	});

	it('보던 구간이나 차례가 바뀌었으면 그 자리에서 다시 그린다', async () => {
		const t = await tab();
		t.connect();
		t.write('a', '내');
		const { revision } = t.view;
		await t.outside(deck('abCd'), 'b');
		expect(t.view.revision).toBeGreaterThan(revision);
		expect(t.messages.at(-1)).toMatchObject({ input: { deck: { segments: [{}, {}, { props: { title: 'C' } }, {}] } }, target: { segment: 'c' } });
		await t.outside(deck('exabCd'), 'c');
		expect(t.titles).toBe('ex내bCd');
		expect(t.view.segment?.id).toBe('c');
		expect(t.merged.mock.calls.at(-1)).toEqual(['다른 곳에서 더한 1번, 2번 슬라이드를 함께 담았습니다.']);
	});

	it('보던 구간을 바깥이 지웠으면 가까운 구간으로 가고 이름으로 알린다', async () => {
		const t = await tab();
		t.write('a', '내');
		await t.outside(deck('abd'), 'b');
		expect(t.titles).toBe('내bd');
		expect(t.view.segment?.id).toBe('d');
		expect(t.merged.mock.calls).toEqual([['다른 곳에서 바뀐 것을 함께 담았습니다. 「c」 뺌']]);
	});

	it('되돌리고 다시 실행해도 바깥의 편집은 남는다. 이미 저장한 편집을 되돌려도 같다', async () => {
		const t = await tab();
		t.write('a', '가');
		await t.save('b');
		t.write('b', '나');
		t.write('c', '다');
		t.step('undo');
		await t.outside(titled('가bcD'), 'c');
		expect(t.titles).toBe('가나cD');
		expect(t.state).toMatchObject({ canUndo: true, canRedo: true });
		t.step('redo');
		expect(t.titles).toBe('가나다D');
		t.step('undo');
		t.step('undo');
		t.step('undo');
		expect(t.titles).toBe('abcD');
		expect(t.state.canUndo).toBe(false);
		await t.save('d');
		expect(t.sent.segments.map(({ props }) => props.title).join('')).toBe('abcD');
	});

	it('바깥이 저장된 내 편집 위를 고쳤으면 그 편집부터 앞은 되돌릴 수 없고, 이력의 판에서 되돌린 알림도 걷는다', async () => {
		const t = await tab();
		t.peek(peek(deck('Zbcd')));
		expect(t.restore({ kind: 'restoreDeck', deck: deck('Zbcd') })).toBe(true);
		await t.save('b');
		t.write('b', '나');
		await t.outside(deck('Abcd'), 'c');
		expect(t.titles).toBe('A나cd');
		expect(t.kept).toHaveBeenCalledOnce();
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('Abcd');
		expect(t.step('undo')).toBe(false);
	});

	it('바깥도 똑같이 고쳤으면 아무것도 바꾸지 않게 된 칸을 빼 되돌리기가 막히지 않는다', async () => {
		const t = await tab();
		t.write('a', '가');
		t.write('b', '나');
		await t.outside(titled('a나cD'), 'b');
		expect(t.titles).toBe('가나cD');
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('a나cD');
		expect(t.step('undo')).toBe(false);
	});

	it('지난 판을 보는 동안에는 보던 것을 그대로 두고 돌아올 때 얹은 덱을 보인다', async () => {
		const t = await tab();
		t.write('a', '내');
		const past = deck('Xbcd');
		t.peek(peek(past));
		await t.outside(deck('abcD'), 'b');
		expect(t.view.deck).toBe(past);
		expect(t.view.peek?.now.segments.map(({ props }) => props.title).join('')).toBe('내bcD');
		t.peek(null);
		expect(t.titles).toBe('내bcD');
	});

	it('겹치거나 합친 덱을 저장할 수 없으면 내 편집과 이력을 그대로 두고 묻는다', async () => {
		const t = await tab();
		t.write('a', '내');
		await t.outside(deck('Abcd'), 'b');
		expect(t.titles).toBe('내bcd');
		expect(t.state.save.conflict).not.toBeNull();
		expect(t.merged).not.toHaveBeenCalled();
		expect(t.step('undo')).toBe(true);
	});
});

describe('다른 곳과 겹친 편집을 고른 탭', () => {
	/** 양쪽이 c를 다르게 고쳤고 a는 여기서, b는 다른 곳에서만 고쳤다. */
	async function conflict() {
		const t = await tab();
		t.write('a', '가');
		t.write('c', '다');
		await t.outside(deck('aBCd'), 'b');
		const number = t.state.save.conflict;
		if (number === null) throw new Error('충돌을 확인하지 못했다');
		const plan = t.planConflict(number);
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		const key = plan?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		return { t, number, key };
	}

	it.each(['mine', 'theirs'] as const)('%s로 합친 판만 보낸다. 무대와 이력도 그 판을 쓰고 되돌리면 바깥 판이다', async (side) => {
		const { t, number, key } = await conflict();
		t.connect();
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests).toHaveLength(2);
		const reply = Promise.withResolvers<Response>();
		t.responses.push(reply.promise);
		const picks = new Map([[key, side]]);
		expect(t.resolveConflict(number, picks)).toBeNull();
		expect(t.resolveConflict(number, picks)).toBeTruthy();
		const result = titled(side === 'mine' ? '가B다d' : '가BCd');
		expect(t.sent).toEqual(result);
		expect(new Headers(t.requests[2].headers).get('if-match')).toBe(tag('b'));
		expect(t.view.deck).toEqual(titled('가b다d'));
		expect(t.state.save).toMatchObject({ label: '저장 중', writable: false, readOnly: false });
		expect(t.write('d', '라')).toBe(false);
		void t.saving.heard(tag('c'));
		reply.resolve(saved('c'));
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.requests).toHaveLength(3);
		expect(t.view).toMatchObject({ deck: result, stored: { deck: result }, savedTag: tag('c'), writable: true });
		expect(t.messages.at(-1)).toMatchObject({ input: { deck: result }, target: { segment: 'c' } });
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('aBCd');
		expect(t.step('undo')).toBe(false);
		expect(t.step('redo')).toBe(true);
		expect(t.view.deck).toEqual(result);
		expect(t.state.save.label).toBe('저장됨');
	});

	it('고르는 동안 내 편집이나 바깥 판이 바뀌거나, 지난 판을 보거나, 연결이 끊기면 보내지 않는다', async () => {
		const { t, number, key } = await conflict();
		const picks = new Map([[key, 'mine' as const]]);
		t.peek(peek(deck('abcd')));
		expect(t.resolveConflict(number, picks)).toBeTruthy();
		t.peek(null);
		const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		expect(t.resolveConflict(number, picks)).toBeTruthy();
		online.mockRestore();
		t.write('d', '라');
		expect(t.planConflict(number)).toBeNull();
		expect(t.resolveConflict(number, picks)).toBeTruthy();
		const second = Number(t.state.save.conflict);
		await t.outside(deck('abCd'), 'c');
		expect(t.resolveConflict(second, picks)).toBeTruthy();
		expect(t.titles).toBe('가b다라');
		expect(t.requests.every(({ method }) => method !== 'PUT')).toBe(true);
	});

	it.each(['겹치지 않는 판', '방금 보낸 판', '같은 판'] as const)('412 뒤 %s을 읽어도 원래 편집과 이력을 남겨 다시 묻고 저절로 보내지 않는다', async (when) => {
		const { t, number, key } = await conflict();
		const remote = when === '같은 판' ? deck('aBCd') : when === '방금 보낸 판' ? titled('가BCd') : deck('abcD');
		const digit = when === '같은 판' ? 'b' : 'c';
		t.responses.push(new Response(null, { status: 412 }), read(remote, digit));
		const picks = new Map([[key, 'theirs' as const]]);
		expect(t.resolveConflict(number, picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.state.save.conflict).toBeGreaterThan(number);
		expect(t.resolveConflict(number, picks)).toBeTruthy();
		expect(t.saving.outside(Number(t.state.save.conflict))).toEqual({ before: deck('abcd'), mine: titled('가b다d'), after: remote });
		expect(t.requests).toHaveLength(4);
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('가bcd');
	});

	it.each(['장면', '권한', '앞 저장 결과'] as const)('%s 때문에 합칠 수 없을 때도 원래의 선택과 내 편집은 남는다', async (cause) => {
		const t = await tab();
		t.write('c', '다');
		const response = read(deck('abCd'), 'b');
		if (cause === '권한') response.headers.set('x-deck-writable', '0');
		if (cause === '앞 저장 결과') {
			t.responses.push(new Response(null, { status: 503 }), response);
			await t.saving.flush();
		} else {
			t.responses.push(response);
			await t.saving.refresh(cause === '장면' ? 'scenes' : undefined);
		}
		const number = Number(t.state.save.conflict);
		expect(t.planConflict(number)?.blocked).toBeTruthy();
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.titles).toBe('ab다d');
		expect(t.saving.outside(number)?.after).toEqual(deck('abCd'));
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(cause === '앞 저장 결과' ? 1 : 0);
	});

	it('합친 판의 저장 응답을 잃으면 다시 읽은 원문으로만 확인한다', async () => {
		const { t, number, key } = await conflict();
		const result = titled('가BCd');
		t.responses.push(new Response(null, { status: 503 }), read(result, 'c'));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.view).toMatchObject({ deck: result, savedTag: tag('c') });
		expect(t.requests).toHaveLength(4);
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('aBCd');
	});

	it('다른 곳의 변경만 택해도 그 판을 확인하고 지웠던 편집을 되살리는 이력을 남기지 않는다', async () => {
		const t = await tab();
		t.write('c', '다');
		await t.outside(deck('abCd'), 'b');
		const number = Number(t.state.save.conflict);
		const key = t.planConflict(number)?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		t.responses.push(saved('b'));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(new Headers(t.requests[2].headers).get('if-match')).toBe(tag('b'));
		expect(t.sent).toEqual(deck('abCd'));
		expect(t.view.savedTag).toBe(tag('b'));
		expect(t.state).toMatchObject({ canUndo: false, canRedo: false });
		expect(t.step('undo')).toBe(false);
		expect(t.step('redo')).toBe(false);
	});

	it.each(['앞 판', '합친 판'] as const)('응답 유실 뒤 조회하는 동안 고친 것은 %s을 읽어도 보존하고 다시 고를 수 있다', async (when) => {
		const { t, number, key } = await conflict();
		const reading = Promise.withResolvers<Response>();
		t.responses.push(new Response(null, { status: 503 }), reading.promise);
		const picks = new Map([[key, 'theirs' as const]]);
		expect(t.resolveConflict(number, picks)).toBeNull();
		const done = t.actions.saved(new AbortController().signal);
		await vi.waitFor(() => expect(t.requests).toHaveLength(4));
		expect(t.write('d', '라')).toBe(true);
		// 보냈던 '가'가 이미 저장됐더라도 그 뒤에 되돌린 'a'가 다시 '가'가 되어서는 안 된다.
		expect(t.write('a', 'a')).toBe(true);
		reading.resolve(when === '앞 판' ? read(deck('aBCd'), 'b') : read(titled('가BCd'), 'c'));
		expect(await done).toBe(false);
		expect(t.titles).toBe('ab다라');
		const again = Number(t.state.save.conflict);
		expect(again).toBeGreaterThan(number);
		const plan = t.planConflict(again);
		expect(plan?.blocked).toBeUndefined();
		t.responses.push(saved('d'));
		expect(t.resolveConflict(again, new Map(plan?.choices.map(({ key }) => [key, 'theirs'])))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(titled('aBC라'));
		expect(new Headers(t.requests[4].headers).get('if-match')).toBe(tag(when === '앞 판' ? 'b' : 'c'));
	});

	it('응답 유실 뒤 보낸 판과 앞 판이 모두 아니면 자동으로 합치지 않고 앞 판이 돌아왔을 때 고르게 한다', async () => {
		const { t, number, key } = await conflict();
		t.responses.push(new Response(null, { status: 503 }), read(deck('aBCD'), 'c'));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.planConflict(Number(t.state.save.conflict))?.blocked).toBeTruthy();
		await t.outside(deck('aBCd'), 'b');
		expect(t.planConflict(Number(t.state.save.conflict))?.blocked).toBeUndefined();
		expect(t.titles).toBe('가b다d');
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
	});

	it('앞서 답을 잃은 묶음의 저장을 확인했으면 이어서 고친 것이 겹쳐도 합칠 수 있다', async () => {
		const t = await tab();
		t.write('a', '가');
		t.responses.push(new Response(null, { status: 503 }), read(titled('가bcd'), 'b'));
		const writing = t.saving.flush();
		t.write('c', '다');
		await writing;
		await t.outside(titled('가bCd'), 'c');
		expect(t.planConflict(Number(t.state.save.conflict))?.choices.map(({ ids }) => ids)).toEqual([['c']]);
	});

	it('합치기를 거절해도 다른 곳의 판과 내 편집을 그대로 비교하고 덮어쓰기를 다시 고를 수 있다', async () => {
		const { t, number, key } = await conflict();
		t.responses.push(Response.json({ message: '그림을 찾지 못했습니다.' }, { status: 422 }));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.state.save.error).toBe('그림을 찾지 못했습니다.');
		expect(t.titles).toBe('가b다d');
		t.responses.push(saved('c'));
		await t.saving.overwrite(Number(t.state.save.conflict));
		expect(t.sent).toEqual(titled('가b다d'));
		expect(t.state.save.label).toBe('저장됨');
	});

	it('응답 본문을 읽지 못해도 잠금을 풀고, 저장 뒤 이력 갱신에 실패하면 저장된 덱을 다시 연다', async () => {
		const t = await tab();
		const local = titled('가b다d');
		expect(t.restore({ kind: 'restoreDeck', deck: local })).toBe(true);
		await t.outside(deck('aBCd'), 'b');
		const number = Number(t.state.save.conflict);
		const key = t.planConflict(number)?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		const picks = new Map([[key, 'theirs' as const]]);
		t.responses.push(new Response(null, { status: 422 }));
		expect(t.resolveConflict(number, picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.view).toMatchObject({ writable: true, deck: local });
		t.kept.mockImplementationOnce(() => { throw new Error('알림을 닫지 못했다'); });
		t.responses.push(saved('c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.view).toMatchObject({ writable: true, savedTag: tag('c'), deck: titled('가BCd') });
		expect(t.write('a', '새 편집')).toBe(true);
	});

	it('합친 판을 보내고 탭을 닫으면 뒤에 온 답을 받아들이거나 더 보내지 않는다', async () => {
		const { t, number, key } = await conflict();
		const reply = Promise.withResolvers<Response>();
		t.responses.push(reply.promise);
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		const done = t.actions.saved(new AbortController().signal);
		t.dispose();
		expect(t.requests[2].signal?.aborted).toBe(true);
		reply.resolve(saved('c'));
		expect(await done).toBe(false);
		expect(t.titles).toBe('가b다d');
		expect(t.requests).toHaveLength(3);
	});

	it('합친 판에 남은 파일만 바깥 판의 태그로 올린다. 전송 중 거절되면 파일과 내 편집을 남긴다', async () => {
		const t = await tab();
		const first = await t.actions.media(new File(['그림'], 'a.png'));
		const other = await t.actions.media(new File(['다른 그림'], 'c.png'));
		if (!first.ok || !other.ok) throw new Error('그림을 넣지 못했다');
		t.write('a', first.ref);
		t.write('c', other.ref);
		await t.outside(deck('abCd'), 'b');
		const number = Number(t.state.save.conflict);
		const key = t.planConflict(number)?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		const picks = new Map([[key, 'theirs' as const]]);
		expect(t.unsaved(t.view.deck.segments).size).toBe(2);
		t.responses.push(new Response(null, { status: 412 }), read(deck('abCD'), 'c'));
		expect(t.resolveConflict(number, picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.unsaved(t.view.deck.segments).size).toBe(2);
		expect(t.requests[2].method).toBe('POST');
		expect(new Headers(t.requests[2].headers).get('if-match')).toBe(tag('b'));
		const ticket = 'f'.repeat(32);
		t.responses.push(new Response(null, { status: 204, headers: { 'x-deck-media': ticket } }), saved('d'));
		expect(t.resolveConflict(Number(t.state.save.conflict), picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		const [upload, put] = t.requests.slice(4);
		expect([upload.method, put.method]).toEqual(['POST', 'PUT']);
		expect(new Headers(upload.headers).get('x-file-sha256')).toBe(first.ref.slice(6));
		expect(new Headers(upload.headers).get('if-match')).toBe(tag('c'));
		expect(new Headers(put.headers).get('if-match')).toBe(tag('c'));
		expect(new Headers(put.headers).get('x-deck-media')).toBe(ticket);
		expect(t.sent.segments.map(({ props }) => props.title)).toEqual([first.ref, 'b', 'C', 'D']);
		expect(t.unsaved(t.view.deck.segments).size).toBe(0);
	});
});
