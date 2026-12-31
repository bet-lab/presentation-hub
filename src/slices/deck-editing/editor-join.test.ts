/** 다른 곳의 편집을 얹은 편집 탭. 얹은 뒤에 되돌리기가 그 편집을 지우거나, 보던 구간과 하던 일을 놓치는지 확인한다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as merging from './deck-merge.client.ts';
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
async function tab(names: string | DeckJson = 'abcd', position: EditorPosition | null = { segment: 'c', beat: 0 }) {
	const responses: (Response | Promise<Response>)[] = [read(typeof names === 'string' ? deck(names) : names, 'a')];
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
	it.each(['일반 편집', '지난 판 복원', '복원 취소'])('%s 뒤 두 번 합쳐도 바로 되돌릴 칸까지만 계산한다', async (mode) => {
		const t = await tab();
		if (mode !== '일반 편집') {
			const op = { kind: 'restoreDeck', deck: deck('Abcd') } as const;
			expect(t.restore(op)).toBe(true);
			if (mode === '복원 취소') expect(t.takeBack(op)).toBe(true);
		}
		for (let i = 0; i < 200; i++) expect(t.write('b', String(i))).toBe(true);
		const merge = vi.spyOn(merging, 'mergeDecks');
		for (const [letters, tag] of [['abCd', 'b'], ['abCD', 'c']]) {
			merge.mockClear();
			await t.outside(deck(letters), tag);
			expect(merge).toHaveBeenCalledTimes(2);
		}
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe((mode === '지난 판 복원' ? 'A' : 'a') + '198CD');
		expect(t.kept).toHaveBeenCalledTimes(mode === '복원 취소' ? 1 : 0);
	});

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
		expect(t.kept).not.toHaveBeenCalled();
		expect(t.step('undo')).toBe(true);
		expect(t.kept).toHaveBeenCalledOnce();
		expect(t.titles).toBe('Abcd');
		expect(t.step('undo')).toBe(false);
	});

	it('복원보다 뒤에 한 편집에서 이력이 끊기면 더 먼 복원의 알림도 걷는다', async () => {
		const t = await tab();
		expect(t.restore({ kind: 'restoreDeck', deck: deck('Abcd') })).toBe(true);
		t.write('b', '나');
		await t.save('b');
		t.write('c', '다');
		await t.outside(titled('A외cd'), 'c');
		expect(t.kept).not.toHaveBeenCalled();
		expect(t.step('undo')).toBe(true);
		expect(t.kept).toHaveBeenCalledOnce();
		expect(t.titles).toBe('A외cd');
		expect(t.state.canUndo).toBe(false);
	});

	it('바깥이 같은 장을 다시 원래대로 고쳐도 첫 합치기 때 끊긴 칸은 되살리지 않는다', async () => {
		const t = await tab();
		t.write('a', '가');
		t.write('a', 'a');
		t.write('b', '나');
		t.write('c', '다');
		await t.outside(deck('Abcd'), 'b');
		await t.outside(deck('abcD'), 'c');
		expect(t.step('undo')).toBe(true);
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('abcD');
		expect(t.state.canUndo).toBe(false);
	});

	it('바깥도 똑같이 고쳐 복원할 칸이 빠지면 그 알림만 한 번 걷는다', async () => {
		const t = await tab();
		expect(t.restore({ kind: 'restoreDeck', deck: deck('Abcd') })).toBe(true);
		t.write('b', '나');
		await t.outside(deck('Abcd'), 'b');
		await t.outside(deck('AbcD'), 'c');
		expect(t.kept).not.toHaveBeenCalled();
		expect(t.step('undo')).toBe(true);
		expect(t.kept).toHaveBeenCalledOnce();
		expect(t.titles).toBe('AbcD');
		expect(t.state.canUndo).toBe(false);
	});

	it('복원한 칸이 빠진 것을 알기 전에 이력을 새로 시작해도 그 알림을 걷는다', async () => {
		const t = await tab();
		expect(t.restore({ kind: 'restoreDeck', deck: deck('Abcd') })).toBe(true);
		t.write('b', '나');
		await t.outside(deck('Abcd'), 'b');
		await t.save('c');
		expect(t.kept).not.toHaveBeenCalled();
		await t.outside(deck('A나cD'), 'd');
		expect(t.titles).toBe('A나cD');
		expect(t.state.canUndo).toBe(false);
		expect(t.kept).toHaveBeenCalledOnce();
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
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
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

	it('합친 판의 검사가 중단됐으면 저장되지 않은 까닭을 알리고 내 편집을 보존한다', async () => {
		const { t, number, key } = await conflict();
		const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
		t.responses.push(Response.json({ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }, { status: 424 }));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.state.save.error).toBe('고친 내용은 화면에 남아 있습니다. ' + reason);
		expect(t.requests.at(-1)?.method).toBe('PUT');
		expect(t.titles).toBe('가b다d');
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

	/** 합치기의 답을 잃었고 직후의 조회는 아직 합치기 전 판이다. */
	async function delayed(side: 'mine' | 'theirs' = 'theirs') {
		const first = await conflict();
		const { t, number, key } = first;
		t.responses.push(new Response(null, { status: 503 }), read(deck('aBCd'), 'b'));
		expect(t.resolveConflict(number, new Map([[key, side]]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		return { ...first, again: Number(t.state.save.conflict) };
	}

	it('처음에는 저장 전 판이 보이고 알림 뒤에 보낸 원문이 보이면 합친 판과 바깥 판의 이력 한 단계만 받아들인다', async () => {
		const { t } = await delayed();
		const result = titled('가BCd');
		t.responses.push(read(result, 'c'));
		await t.saving.heard(tag('c'));
		expect(t.state.save).toMatchObject({ label: '저장됨', conflict: null, error: null, pending: 0 });
		expect(t.view).toMatchObject({ deck: result, stored: { deck: result }, savedTag: tag('c') });
		await t.saving.heard(tag('c'));
		expect(t.requests).toHaveLength(5);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('aBCd');
		expect(t.step('undo')).toBe(false);
		expect(t.step('redo')).toBe(true);
		expect(t.view.deck).toEqual(result);
	});

	it('알림으로 합치기 전 판을 거듭 읽어도 저장 오류와 직전 선택을 유지한다', async () => {
		const { t, number, again } = await delayed();
		const { error } = t.state.save;
		expect(error).toContain('저장 결과를 확인하지 못했습니다.');
		await t.outside(deck('aBCd'), 'b');
		expect(t.state.save).toMatchObject({ error, conflict: again });
		t.responses.push(read(deck('aBCd'), 'b'));
		await t.saving.heard(tag('b'));
		expect(t.state.save).toMatchObject({ error, conflict: again });
		expect(t.saving.retryMergeFrom(again)).toBe(number);
		await t.outside(titled('가BCd'), 'c');
		expect(t.state.save).toMatchObject({ label: '저장됨', error: null, conflict: null });
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
	});

	it('다시 시도한 뒤에는 같은 판의 알림에 오류를 다시 띄우거나 합친 판을 재전송하지 않는다', async () => {
		const { t, number, again, key } = await delayed();
		expect(t.state.save.error).toContain('저장 결과를 확인하지 못했습니다.');
		expect(again).toBeGreaterThan(number);
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeTruthy();
		expect(t.saving.retryMergeFrom(again)).toBe(number);
		expect(t.saving.retryMergeFrom(number)).toBeNull();
		t.responses.push(read(deck('aBCd'), 'b'));
		await t.saving.retry();
		expect(t.state.save.error).toBeNull();
		await t.outside(deck('aBCd'), 'b');
		expect(t.state.save).toMatchObject({ error: null, conflict: again });
		expect(t.saving.retryMergeFrom(again)).toBe(number);
		await t.outside(titled('가BCd'), 'c');
		expect(t.state.save.label).toBe('저장됨');
		expect(t.saving.retryMergeFrom(again)).toBeNull();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
	});

	it('새 번호로 다시 고른 내용을 저장하면 오류를 거두고 새 선택만 이력에 남긴다', async () => {
		const { t, again, key } = await delayed();
		t.responses.push(saved('c'));
		expect(t.resolveConflict(again, new Map([[key, 'mine']]))).toBeNull();
		expect(t.state.save.error).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.titles).toBe('가B다d');
		expect(t.saving.retryMergeFrom(again)).toBeNull();
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('aBCd');
	});

	it.each([
		[412, false, false], [412, true, false], [503, true, false], [503, true, true]
	] as const)('재제출이 %i여도 마지막에 승인한 원문을 확인하면 이력 한 칸만 남긴다 (다른 초안 %s, 늦은 알림 %s)', async (status, edited, later) => {
		const { t, key } = await delayed();
		if (edited) t.write('c', '셋');
		const result = titled('가BCd');
		t.responses.push(new Response(null, { status }), later ? read(deck('aBCd'), 'b') : read(result, 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(!later);
		if (later) {
			expect(t.state.save.error).toContain('저장 결과를 확인하지 못했습니다.');
			await t.outside(deck('aBCd'), 'b');
			expect(t.state.save.error).toContain('저장 결과를 확인하지 못했습니다.');
			expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
			await t.outside(result, 'c');
		}
		await t.saving.heard(tag('c'));
		expect(t.state.save).toMatchObject({ label: '저장됨', conflict: null, error: null, pending: 0 });
		expect(t.view.deck).toEqual(result);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('aBCd');
		expect(t.step('undo')).toBe(false);
		expect(t.step('redo')).toBe(true);
		expect(t.view.deck).toEqual(result);
	});

	/** 앞선 합치기가 먼저 저장된 동안 같은 바깥 판에 반대쪽을 골라 보냈다. */
	async function changedPick(first: 'mine' | 'theirs', status: 412 | 503, later = false) {
		const { t, key, again } = await delayed(first);
		const after = t.sent;
		t.responses.push(new Response(null, { status }), later ? read(deck('aBCd'), 'b') : read(after, 'c'));
		expect(t.resolveConflict(again, new Map([[key, first === 'mine' ? 'theirs' : 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		if (later) await t.outside(after, 'c');
		return { t, after, mine: t.sent, number: Number(t.state.save.conflict) };
	}

	it.each([
		['theirs', 412, false], ['mine', 412, false], ['theirs', 503, false], ['mine', 503, true]
	] as const)('%s 대신 반대쪽을 선택한 재제출이 %i면 직전 선택과 먼저 저장된 판을 다시 견준다', async (first, status, later) => {
		const { t, after, mine, number } = await changedPick(first, status, later);
		await t.outside(after, 'c');
		expect(t.titles).toBe('가b다d');
		expect(t.saving.outside(number)).toEqual({ before: deck('abcd'), mine: titled('가b다d'), after });
		expect(t.saving.outside(number, 'merge')).toEqual({ before: deck('abcd'), mine, after, reselected: true });
		expect(t.saving.retryMergeFrom(number)).toBeNull();
		const plan = t.planConflict(number);
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		const key = plan?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(after);
		t.responses.push(saved('d'));
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(mine);
		expect(new Headers(t.requests.at(-1)?.headers).get('if-match')).toBe(tag('c'));
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(after);
		expect(t.step('undo')).toBe(false);
	});

	it.each(['내 편집', '바깥 편집', '장면'] as const)('직전 선택을 비교하다 %s이 바뀌면 이전 승인을 쓰지 않는다', async (change) => {
		const { t, after, number } = await changedPick('mine', 412);
		expect(t.saving.outside(number, 'merge')?.reselected).toBe(true);
		if (change === '내 편집') t.write('d', '라');
		else if (change === '바깥 편집') await t.outside(titled('가B다D'), 'd');
		else {
			t.responses.push(read(after, 'c'));
			await t.saving.refresh('scenes');
		}
		expect(t.saving.outside(number, 'merge')).toBeNull();
		const current = Number(t.state.save.conflict);
		expect(t.saving.outside(current, 'merge')).toEqual(t.saving.outside(current));
		expect(t.titles).toBe(change === '내 편집' ? '가b다라' : '가b다d');
	});

	it.each([
		['theirs', 503, '저장 전'], ['mine', 503, '저장 전'],
		['theirs', 412, '바깥'], ['mine', 412, '바깥'],
		['theirs', 412, '조회 중'], ['mine', 412, '조회 중'],
		['theirs', 422, '거절 뒤'], ['mine', 422, '거절 뒤']
	] as const)('%s 대신 다시 골라 %i를 받고 %s에 더 고쳤으면 앞선 선택으로 조용히 되돌아가지 않는다', async (first, status, where) => {
		const { t, key, again } = await delayed(first);
		const earlier = t.sent;
		const reading = Promise.withResolvers<Response>();
		t.responses.push(new Response(null, { status }));
		if (status === 503) t.responses.push(read(deck('aBCd'), 'b'));
		if (status === 412) t.responses.push(reading.promise);
		expect(t.resolveConflict(again, new Map([[key, first === 'mine' ? 'theirs' : 'mine']]))).toBeNull();
		const approved = t.sent;
		const done = t.actions.saved(new AbortController().signal);
		if (status === 412) {
			await vi.waitFor(() => expect(t.requests).toHaveLength(6));
			if (where === '조회 중') expect(t.write('d', '라')).toBe(true);
			reading.resolve(read(where === '바깥' ? titled(first === 'mine' ? '가B다D' : '가BCD') : earlier, 'c'));
		}
		expect(await done).toBe(false);
		if (status !== 412) {
			expect(t.write('d', '라')).toBe(true);
			await t.outside(earlier, 'c');
		}
		const after = t.saving.outside(Number(t.state.save.conflict))?.after;
		if (!after) throw new Error('승인하기 전 다시 물어야 한다');
		await t.outside(after, 'c');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		const result = plan?.resolve(new Map([[key, 'mine']]));
		expect(result?.segments[2]).toEqual(approved.segments[2]);
		expect(result?.segments[3].props.title).toBe(where === '바깥' ? 'D' : '라');
		expect(plan?.resolve(new Map([[key, 'theirs']]))?.segments[3].props.title).toBe(where === '바깥' ? 'D' : '라');
		expect(t.titles).toBe(where === '바깥' ? '가b다d' : '가b다라');
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
	});

	it('직전 선택으로 다시 합친 응답도 잃었다가 같은 승인을 확인하면 먼저 저장된 판부터 이력 한 칸을 남긴다', async () => {
		const t = await tab();
		t.write('a', '2');
		await t.outside(titled('aXcd'), 'b');
		await t.outside(titled('ZXcd'), 'c');
		t.write('b', '1');
		t.write('d', '2');
		async function submit(side: 'mine' | 'theirs', status: number, remote?: Response) {
			const number = Number(t.state.save.conflict);
			const picks = t.planConflict(number)?.choices.map(({ key, ids }) => [key, ids.includes('a') ? side : 'mine'] as const);
			t.responses.push(new Response(null, { status }));
			if (remote) t.responses.push(remote);
			expect(t.resolveConflict(number, new Map(picks))).toBeNull();
			return t.actions.saved(new AbortController().signal);
		}
		expect(await submit('mine', 503, read(titled('ZXcd'), 'c'))).toBe(false);
		const first = t.sent;
		expect(first).toEqual(titled('21c2'));
		expect(await submit('theirs', 422)).toBe(false);
		const last = t.sent;
		expect(last).toEqual(titled('Z1c2'));
		await t.outside(first, 'd');
		expect(await submit('mine', 503, read(first, 'd'))).toBe(false);
		expect(t.sent).toEqual(last);
		expect(await submit('mine', 412, read(last, 'e'))).toBe(true);
		expect(t.view).toMatchObject({ deck: last, savedTag: tag('e') });
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(first);
		expect(t.step('undo')).toBe(false);
	});

	it.each([['theirs', 'a'], ['mine', 'c']] as const)('먼저 저장된 %s와 비교하는 중 %s를 되돌렸으면 다시 저장해도 되살리지 않는다', async (first, id) => {
		const { t, after } = await changedPick(first, 412);
		if (id === 'c') expect(t.step('undo')).toBe(true);
		else expect(t.write('a', 'a')).toBe(true);
		await t.outside(after, 'c');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		if (plan?.blocked) expect(t.resolveConflict(number, new Map())).toBeTruthy();
		else {
			const result = plan?.resolve(new Map(plan.choices.map(({ key }) => [key, 'mine'])));
			expect(result?.segments.find((row) => row.id === id)?.props.title).toBe(id);
		}
		expect(t.titles).toBe(id === 'c' ? '가bcd' : 'ab다d');
	});

	it.each(['덮어쓰기', '다시 읽기'] as const)('직전 선택을 비교한 뒤 %s를 하면 실제 초안과 저장된 판을 쓴다', async (action) => {
		const { t, after, number } = await changedPick('mine', 412);
		if (action === '덮어쓰기') {
			t.responses.push(saved('d'));
			await t.saving.overwrite(number);
			expect(t.sent).toEqual(titled('가b다d'));
			expect(new Headers(t.requests.at(-1)?.headers).get('if-match')).toBe(tag('c'));
		} else {
			t.responses.push(read(after, 'c'));
			await t.saving.reload(number);
			expect(t.view.deck).toEqual(after);
			expect(t.step('undo')).toBe(false);
		}
		expect(t.state.save).toMatchObject({ label: '저장됨', error: null, conflict: null });
	});

	it('재선택과 함께 되돌린 글은 먼저 저장된 원문이 뒤늦게 보여도 되살리지 않는다', async () => {
		const { t, key } = await delayed();
		t.write('a', 'a');
		t.write('d', '라');
		t.responses.push(new Response(null, { status: 412 }), read(titled('가BCd'), 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.sent).toEqual(titled('aB다라'));
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual(titled('aB다라'));
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(titled('aBC라'));
	});

	it.each(['그대로', '내 편집', '바깥 편집', '덮어쓰기 거절', '다시 읽기 실패'] as const)('초안까지 바뀌어 되돌린 글이 되살아나면 합치기를 멈춘다 (%s)', async (when) => {
		const { t, key } = await delayed();
		t.write('a', 'a');
		t.write('c', '셋');
		t.responses.push(new Response(null, { status: 412 }), read(titled('가BCd'), 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		const number = Number(t.state.save.conflict);
		expect(t.planConflict(number)?.blocked).toBeTruthy();
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeTruthy();
		if (when === '내 편집') t.write('d', '라');
		if (when === '덮어쓰기 거절') {
			t.responses.push(new Response(null, { status: 412 }), read(titled('가BCD'), 'd'));
			await t.saving.overwrite(number);
		}
		if (when === '다시 읽기 실패') {
			t.responses.push(new Response(null, { status: 503 }));
			await t.saving.reload(number);
		}
		const changed = when === '바깥 편집' || when === '덮어쓰기 거절';
		await t.outside(titled(changed ? '가BCD' : '가BCd'), changed ? 'd' : 'c');
		expect(t.planConflict(Number(t.state.save.conflict))?.blocked).toBeTruthy();
		expect(t.titles).toBe(when === '내 편집' ? 'ab셋라' : 'ab셋d');
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(when === '덮어쓰기 거절' ? 3 : 2);
	});

	/** 거절을 확인한 뒤에야 앞선 저장이 보였다. 409는 바로 읽고, 나머지는 바깥 알림에 읽는다. */
	async function rejectedRetry(status: number, pick: 'mine' | 'theirs') {
		const { t, again, key } = await delayed();
		const earlier = t.sent;
		const response = read(earlier, 'c');
		if (status === 409 || status === 403) response.headers.set('x-deck-writable', '0');
		if (status === 409) response.headers.set('x-deck-held', 'live');
		t.responses.push(Response.json({ message: '거절' }, { status }), response);
		expect(t.resolveConflict(again, new Map([[key, pick]]))).toBeNull();
		await t.actions.saved(new AbortController().signal);
		if (status !== 409) {
			expect(t.state.save.error).toBe('거절');
			expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
			await t.saving.heard(tag('c'));
		}
		expect(t.state.save.writable).toBe(status === 422);
		if (status === 409) expect(t.state.save.hold).toContain('잠시 멈췄습니다.');
		await t.outside(earlier, 'c');
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		return { t, earlier };
	}

	it.each([403, 409, 422])('재제출이 %i로 거절돼도 앞서 답을 잃은 같은 원문이 저장된 것을 확인하면 이력을 남긴다', async (status) => {
		const { t, earlier } = await rejectedRetry(status, 'theirs');
		expect(t.state.save).toMatchObject({ label: '저장됨', error: null, conflict: null });
		expect(t.view.deck).toEqual(earlier);
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('aBCd');
		expect(t.step('undo')).toBe(false);
	});

	it.each([403, 409, 422])('다시 고른 선택이 %i로 거절되고 앞선 원문이 저장되면 두 선택을 모두 남겨 묻는다', async (status) => {
		const { t, earlier } = await rejectedRetry(status, 'mine');
		const number = Number(t.state.save.conflict);
		expect(t.saving.outside(number, 'merge')).toMatchObject({ reselected: true, mine: t.sent, after: earlier });
		expect(t.planConflict(number)?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(t.titles).toBe('가b다d');
	});

	it.each(['재제출', '조회'])('%s 중 404로 사라진 덱이 앞서 보낸 원문과 똑같이 돌아와도 승인하지 않는다', async (when) => {
		const { t, again, key } = await delayed();
		const earlier = t.sent;
		t.responses.push(new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } }));
		if (when === '재제출') {
			expect(t.resolveConflict(again, new Map([[key, 'theirs']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		} else await t.saving.refresh();
		await t.outside(earlier, 'c');
		expect(t.state.save.conflict).toBeGreaterThan(again);
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
		expect(t.titles).toBe('가b다d');
	});

	it.each([403, 409, 412, 422])('앞선 미확인 결과와 다르고 %i로 거절된 원문만 같으면 다시 묻는다', async (status) => {
		const { t, again, key } = await delayed();
		t.responses.push(new Response(null, { status }), read(titled('가B다d'), 'c'));
		expect(t.resolveConflict(again, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		if (status !== 412 && status !== 409) await t.saving.heard(tag('c'));
		expect(t.state.save.conflict).toBeGreaterThan(again);
		expect(t.titles).toBe('가b다d');
		expect(t.saving.outside(Number(t.state.save.conflict), 'merge')?.reselected).toBeUndefined();
	});

	it('다시 읽은 파일의 덱 내용이 같아도 원문이 다르면 늦게 보낸 판으로 자동 확정하지 않는다', async () => {
		const { t } = await delayed();
		t.responses.push(new Response(JSON.stringify(titled('가BCd')), { headers: { etag: tag('c'), 'x-deck-writable': '1' } }));
		await t.saving.heard(tag('c'));
		expect(t.titles).toBe('가b다d');
		expect(t.state.save.conflict).not.toBeNull();
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
	});

	it('첫 조회 뒤 새로 고쳤다 되돌려도 옛 선택을 표시하거나 늦게 확인된 원문으로 덮지 않는다', async () => {
		const { t } = await delayed();
		expect(t.write('d', '라')).toBe(true);
		expect(t.step('undo')).toBe(true);
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
		await t.outside(titled('가BCd'), 'c');
		expect(t.titles).toBe('가b다d');
		const number = Number(t.state.save.conflict);
		expect(t.planConflict(number)?.resolve(new Map())).toEqual(titled('가BCd'));
		expect(t.state.save.error).toBeNull();
	});

	it.each(['저장 전', '저장 뒤', '거절 뒤', '앞뒤', '다른 장'] as const)('바깥을 고른 장에 내 값을 다시 쓰면 이미 승인한 것으로 보지 않는다 (%s)', async (when) => {
		const t = await tab();
		t.write('c', '1');
		t.write('d', '1');
		await t.outside(titled('abcX'), 'b');
		const number = Number(t.state.save.conflict);
		const key = t.planConflict(number)?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		t.responses.push(new Response(null, { status: 503 }), read(titled('abcX'), 'b'));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		const after = t.sent;
		t.write('a', '1');
		if (when === '저장 전' || when === '앞뒤') t.write('d', '2');
		if (when === '저장 전') t.write('d', '1');
		await t.outside(after, 'c');
		if (when === '저장 뒤' || when === '거절 뒤') t.write('d', '2');
		if (when === '거절 뒤') {
			t.responses.push(new Response(null, { status: 422 }));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'mine']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		}
		if (when !== '다른 장' && when !== '저장 전') t.write('d', '1');
		await t.outside(after, 'c');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(t.titles).toBe('1b11');
		if (when === '다른 장') {
			expect(plan?.resolve(new Map())).toEqual(titled('1b1X'));
		} else {
			expect(plan?.choices.map(({ ids }) => ids)).toEqual([['d']]);
			expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual(titled('1b11'));
			expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(titled('1b1X'));
		}
	});

	/** d를 지웠다가 바깥의 수정을 고른 합치기가 첫 조회 때 아직 저장되지 않았다. */
	async function lateRemoval(names = 'abcd', outside = deck('abcD')) {
		const t = await tab(names);
		t.write('a', 'A');
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		await t.outside(outside, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:d', 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		return t;
	}

	it.each([
		{ names: 'abcd', outside: 'abcD', kept: 'AbcD', removed: 'Abc' },
		{ names: 'abdc', outside: 'abDcx', kept: 'AbDcx', removed: 'Abcx' }
	])('바깥을 고른 d를 되돌렸다 다시 지우면 늦은 저장 뒤 삭제 여부를 묻는다 ($names)', async ({ names, outside, kept, removed }) => {
		const t = await lateRemoval(names, deck(outside));
		expect(t.sent).toEqual(deck(kept));
		expect(t.step('undo')).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		await t.outside(t.sent, 'c');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		expect(t.titles).toBe('Abc');
		expect(plan?.choices).toMatchObject([{ key: 'slide:d', mine: [], theirs: [segment('D')] }]);
		const mine = new Map([['slide:d', 'mine']] as const);
		expect(plan?.resolve(mine)).toEqual(deck(removed));
		expect(plan?.resolve(new Map([['slide:d', 'theirs']]))).toEqual(deck(kept));
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
		t.responses.push(saved('d'));
		expect(t.resolveConflict(number, mine)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(deck(removed));
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(deck(kept));
	});

	it.each([
		{ latest: 'AbcD', tag: 'c', expected: 'ABcD' },
		{ latest: 'Abcd', tag: 'd', expected: 'ABcd' }
	])('다른 장만 고치면 승인한 d를 남기고 두 번째 합치기 뒤 다시 지운 경우에만 묻는다 ($latest)', async ({ latest, tag, expected }) => {
		const t = await lateRemoval();
		t.write('b', 'B');
		await t.outside(t.sent, 'c');
		if (tag === 'd') await t.outside(deck(latest), tag);
		const number = Number(t.state.save.conflict);
		expect(t.planConflict(number)?.resolve(new Map())).toEqual(deck(expected));
		t.responses.push(new Response(null, { status: 503 }), read(deck(latest), tag));
		expect(t.resolveConflict(number, new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.step('undo')).toBe(true);
		expect(t.step('undo')).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		await t.outside(t.sent, 'e');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ key }) => key)).toEqual(['slide:d']);
		expect(plan?.resolve(new Map([['slide:d', 'mine']]))).toEqual(deck('Abc'));
		expect(plan?.resolve(new Map([['slide:d', 'theirs']]))).toEqual(deck(latest));
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
	});

	it('다시 지운 d를 바깥에서 옮겼으면 합치기만 막고 두 판을 남긴다', async () => {
		const t = await lateRemoval('abdc', deck('abDc'));
		expect(t.step('undo')).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		await t.outside(deck('AbcD'), 'c');
		const number = Number(t.state.save.conflict);
		expect(t.planConflict(number)?.blocked).toBeTruthy();
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.saving.outside(number)).toMatchObject({ mine: deck('Abc'), after: deck('AbcD') });
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
	});

	/** c와 d가 이어진 장이거나 함께 고르는 버전의 짝이다. */
	function groupDeck(link: 'part' | 'pair') {
		const original = deck('eabcd');
		for (const row of original.segments.slice(-2)) {
			if (link === 'part') row.part = 'p';
			else row.takes = [{ id: 'now', name: '지금', use: true }, { ...segment('old'), name: '이전', pair: 'p' }];
		}
		return original;
	}

	/** c를 고치고 d를 지웠다. 두 장의 묶음, 덱 제목, e 모두 바깥을 골랐고 첫 조회에는 아직 반영되지 않았다. */
	async function lateGroup(link: 'part' | 'pair' = 'part') {
		const original = groupDeck(link);
		const t = await tab(original);
		t.write('a', '1');
		t.actions.commit({ kind: 'setDeck', title: '하나' });
		t.write('e', '5');
		expect(t.write('c', '3')).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		const outside = structuredClone(original);
		outside.title = '밖';
		outside.segments[0].props.title = outside.segments[4].props.title = '밖';
		await t.outside(outside, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		const picks = new Map([['slide:c', 'theirs'], ['slide:e', 'theirs'], ['setting:title', 'theirs']] as const);
		expect(t.resolveConflict(Number(t.state.save.conflict), picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		return t;
	}

	it.each(['part', 'pair'] as const)('%s의 다른 장만 바깥에서 고쳤어도 내가 다시 살린 장을 묶어서 묻는다', async (link) => {
		const original = groupDeck(link);
		const t = await tab(original);
		t.write('a', '1');
		t.write('c', '3');
		const outside = structuredClone(original);
		outside.segments[4].props.title = '밖';
		await t.outside(outside, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:c', 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.actions.commit({ kind: 'remove', ids: ['c'] })).toBe(true);
		expect(t.step('undo')).toBe(true);
		await t.outside(t.sent, 'c');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c', 'd']]);
		expect(plan?.resolve(new Map([['slide:c', 'mine']]))).toEqual(t.view.deck);
		expect(plan?.resolve(new Map([['slide:c', 'theirs']]))).toEqual(t.sent);
	});

	it('제목만 고치면 승인한 노트를 남기고 묶음의 내 노트를 다시 쓰면 두 장을 묻는다', async () => {
		const original = groupDeck('part');
		const t = await tab(original);
		t.write('a', '1');
		t.actions.commit({ kind: 'setNotes', id: 'c', notes: '내 노트' });
		const outside = structuredClone(original);
		outside.segments[4].notes = '바깥 노트';
		await t.outside(outside, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:c', 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		t.actions.commit({ kind: 'setDeck', title: '새 제목' });
		await t.outside(t.sent, 'c');
		const approved = { ...t.sent, title: '새 제목' };
		expect(t.planConflict(Number(t.state.save.conflict))?.resolve(new Map())).toEqual(approved);
		for (const notes of ['다른 노트', '내 노트']) t.actions.commit({ kind: 'setNotes', id: 'c', notes });
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c', 'd']]);
		expect(plan?.resolve(new Map([['slide:c', 'mine']]))).toEqual(t.view.deck);
		expect(plan?.resolve(new Map([['slide:c', 'theirs']]))).toEqual(approved);
	});

	it.each([1, 2])('바깥이 c만 고친 합치기가 %i번 늦어도 d를 다시 지우면 별도로 지운 b와 함께 묻는다', async (count) => {
		const original = groupDeck('part');
		const t = await tab(original);
		t.write('a', '1');
		t.actions.commit({ kind: 'remove', ids: ['d'] });
		if (count === 2) t.actions.commit({ kind: 'move', ids: ['b'], index: 0 });
		const outside = structuredClone(original);
		outside.segments[2].props.title = outside.segments[3].props.title = '밖';
		await t.outside(outside, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:c', 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		if (count === 2) {
			expect(t.step('undo')).toBe(true);
			await t.outside(t.sent, 'c');
			t.responses.push(new Response(null, { status: 503 }), read(t.sent, 'c'));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			expect(t.sent.segments.map(({ props }) => props.title)).toEqual(['e', '1', '밖', '밖', 'd']);
		}
		expect(t.step('undo')).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['b'] })).toBe(true);
		await t.outside(t.sent, 'd');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['b'], ['c', 'd']]);
		expect(t.resolveConflict(number, new Map([['slide:b', 'mine']]))).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(count);
		expect(plan?.resolve(new Map([['slide:b', 'mine'], ['slide:c', 'mine']]))).toEqual(t.view.deck);
		expect(plan?.resolve(new Map([['slide:b', 'theirs'], ['slide:c', 'theirs']]))).toEqual(t.sent);
	});

	it.each(['part', 'pair'] as const)('%s로 묶인 두 장 중 고친 장은 남기고 다른 장을 다시 지우면 한 묶음으로 고른다', async (link) => {
		const t = await lateGroup(link);
		expect(t.step('undo')).toBe(true);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		await t.outside(t.sent, 'c');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c', 'd']]);
		expect(plan?.resolve(new Map([['slide:c', 'mine']]))?.segments.map(({ props }) => props.title)).toEqual(['밖', '1', 'b', '3']);
		expect(plan?.resolve(new Map([['slide:c', 'theirs']]))).toEqual(t.sent);
	});

	it.each(['setting:title', 'slide:e', 'slide:c'] as const)('묶음의 한 장을 지운 합치기가 두 번 늦어도 다시 고친 %s만 묻고 저장한다', async (key) => {
		const t = await lateGroup();
		t.write('a', '2');
		const first = t.sent;
		await t.outside(first, 'c');
		t.responses.push(new Response(null, { status: 503 }), read(first, 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		const mine = structuredClone(t.sent);
		if (key === 'setting:title') {
			t.actions.commit({ kind: 'setDeck', title: '둘' });
			t.actions.commit({ kind: 'setDeck', title: '하나' });
			mine.title = '하나';
		} else if (key === 'slide:e') {
			t.write('e', '6');
			t.write('e', '5');
			mine.segments[0].props.title = '5';
		} else {
			expect(t.step('undo')).toBe(true);
			expect(t.step('undo')).toBe(true);
			expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
			mine.segments[1].props.title = '1';
			mine.segments[3].props.title = '3';
			mine.segments.pop();
		}
		await t.outside(t.sent, 'd');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		expect(plan?.choices.map((choice) => choice.key)).toEqual([key]);
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(key === 'slide:c' ? first : t.sent);
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		t.responses.push(saved('e'));
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(mine);
	});

	/** 지웠던 d를 살려 3으로 고쳤다가 바깥의 D를 고른 두 번째 합치기도 아직 답이 없다. */
	async function lateRestoration() {
		const t = await lateRemoval();
		expect(t.step('undo')).toBe(true);
		t.write('d', '3');
		t.write('b', '2');
		const first = t.sent;
		await t.outside(first, 'c');
		t.responses.push(new Response(null, { status: 503 }), read(first, 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:d', 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		return t;
	}

	it('앞서 지운 장을 살려 고치고 바깥을 고른 뒤 다시 삭제를 되돌리면 복원한 값도 묻는다', async () => {
		const t = await lateRestoration();
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		expect(t.step('undo')).toBe(true);
		await t.outside(t.sent, 'd');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ key }) => key)).toEqual(['slide:d']);
		expect(plan?.resolve(new Map([['slide:d', 'mine']]))).toEqual(titled('A2c3'));
		expect(plan?.resolve(new Map([['slide:d', 'theirs']]))).toEqual(titled('A2cD'));
	});

	it.each(['mine', 'theirs'] as const)('다시 살린 d를 늦은 저장 뒤 바깥에서 지웠으면 양쪽을 묻고 %s만 저장한다', async (side) => {
		const t = await lateRestoration();
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		expect(t.step('undo')).toBe(true);
		await t.outside(t.sent, 'd');
		const kept = titled('A2c3');
		const removed = titled('A2cD');
		removed.segments.pop();
		await t.outside(removed, 'e');
		const number = Number(t.state.save.conflict);
		await t.outside(removed, 'e');
		const plan = t.planConflict(number);
		expect(plan?.choices).toMatchObject([{ key: 'slide:d', mine: [kept.segments[3]], theirs: [] }]);
		expect(plan?.resolve(new Map([['slide:d', 'mine']]))).toEqual(kept);
		expect(plan?.resolve(new Map([['slide:d', 'theirs']]))).toEqual(removed);
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		t.responses.push(saved(side === 'mine' ? 'f' : 'e'));
		expect(t.resolveConflict(number, new Map([['slide:d', side]]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(side === 'mine' ? kept : removed);
	});

	it('다른 장만 고치고 새 장을 더했다면 바깥에서 지운 d를 되살리거나 새 장을 지울지 묻지 않는다', async () => {
		const t = await lateRestoration();
		t.write('b', '5');
		expect(t.actions.commit({ kind: 'insert', index: 0, id: 'x', scene: 'title', seed: 1, props: { title: 'x' } })).toBe(true);
		await t.outside(t.sent, 'd');
		const removed = t.sent;
		removed.segments.pop();
		await t.outside(removed, 'e');
		const expected = structuredClone(t.view.deck);
		expected.segments.pop();
		expect(t.planConflict(Number(t.state.save.conflict))?.resolve(new Map())).toEqual(expected);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
	});

	it.each(['장 수정', '장 삽입'] as const)('바깥의 삭제를 승인한 합치기도 늦어지면 그 뒤 되살린 d를 다시 묻는다 (%s)', async (change) => {
		const t = await lateRestoration();
		if (change === '장 수정') t.write('a', '6');
		else expect(t.actions.commit({ kind: 'insert', index: 0, id: 'x', scene: 'title', seed: 1, props: { title: 'x' } })).toBe(true);
		await t.outside(t.sent, 'd');
		const removed = t.sent;
		removed.segments.pop();
		await t.outside(removed, 'e');
		const keep = structuredClone(t.view.deck);
		const drop = structuredClone(keep);
		drop.segments.pop();
		t.responses.push(new Response(null, { status: 503 }), read(removed, 'e'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.sent).toEqual(drop);
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		expect(t.step('undo')).toBe(true);
		await t.outside(drop, 'f');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		expect(plan?.choices.map(({ key }) => key)).toEqual(['slide:d']);
		expect(plan?.resolve(new Map([['slide:d', 'mine']]))).toEqual(keep);
		expect(plan?.resolve(new Map([['slide:d', 'theirs']]))).toEqual(drop);
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
	});

	it('되살린 d를 덮어쓰다가 바깥의 삭제로 412를 받으면 그대로 남길지 지울지 묻는다', async () => {
		const t = await lateRestoration();
		expect(t.actions.commit({ kind: 'remove', ids: ['d'] })).toBe(true);
		expect(t.step('undo')).toBe(true);
		await t.outside(t.sent, 'd');
		const removed = t.sent;
		removed.segments.pop();
		t.responses.push(new Response(null, { status: 412 }), read(removed, 'e'));
		await t.saving.overwrite(Number(t.state.save.conflict));
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ key }) => key)).toEqual(['slide:d']);
		expect(plan?.resolve(new Map([['slide:d', 'mine']]))).toEqual(titled('A2c3'));
		expect(plan?.resolve(new Map([['slide:d', 'theirs']]))).toEqual(removed);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
	});

	it('앞 장 c를 지우고 d는 내 값으로 남겼다면 바깥이 지웠던 d의 옛 자리를 찾느라 합치기를 막지 않는다', async () => {
		const t = await lateRestoration();
		expect(t.actions.commit({ kind: 'remove', ids: ['c'] })).toBe(true);
		await t.outside(t.sent, 'd');
		t.responses.push(new Response(null, { status: 503 }), read(t.sent, 'd'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		t.write('d', '4');
		t.write('d', '3');
		await t.outside(t.sent, 'e');
		const removed = t.sent;
		removed.segments.pop();
		await t.outside(removed, 'f');
		t.responses.push(new Response(null, { status: 503 }), read(removed, 'f'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:d', 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		t.write('a', '5');
		t.write('a', 'A');
		await t.outside(t.sent, '1');
		expect(t.planConflict(Number(t.state.save.conflict))?.resolve(new Map())).toEqual(t.view.deck);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(4);
	});

	/** 바깥에서 d를 옮긴 뒤 옛 자리에 x를 넣는다. 세 번째 요청에는 지난 비교의 자리를 정할 수 없다. */
	async function lateMove() {
		const t = await tab('abdc');
		t.write('a', '1');
		t.actions.commit({ kind: 'setDeck', title: '하나' });
		t.actions.commit({ kind: 'remove', ids: ['d'] });
		const outside = deck('abDc', '밖');
		await t.outside(outside, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		const picks = new Map([['slide:d', 'theirs'], ['setting:title', 'theirs']] as const);
		expect(t.resolveConflict(Number(t.state.save.conflict), picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		// 바깥에서 d를 끝으로 옮겼다. 지금은 x와 자리가 달라 함께 담을 수 있다.
		let remote = t.sent;
		const [moved] = remote.segments.splice(2, 1);
		remote.segments.push(moved);
		expect(t.actions.commit({ kind: 'insert', index: 2, id: 'x', scene: 'title', seed: 1, props: { title: 'x' } })).toBe(true);
		for (const [value, digit] of [['2', 'c'], ['3', 'd']]) {
			t.write('a', value);
			await t.outside(remote, digit);
			t.responses.push(new Response(null, { status: 503 }), read(remote, digit));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			remote = t.sent;
		}
		return { t, remote };
	}

	it('마지막 합치기 뒤 내 편집이 없으면 옛 자리를 몰라도 바깥의 추가 편집을 합친다', async () => {
		const { t, remote } = await lateMove();
		remote.segments[1].props.title = '또';
		await t.outside(remote, 'e');
		const number = Number(t.state.save.conflict);
		await t.outside(remote, 'e');
		expect(t.planConflict(number)?.resolve(new Map())).toEqual(remote);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
		t.responses.push(saved('e'));
		expect(t.resolveConflict(number, new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.view.deck).toEqual(remote);
	});

	it('바깥이 옮긴 d의 옛 자리에 새 장을 넣어 비교 기준을 복원할 수 없으면 다시 쓴 제목을 덮지 않는다', async () => {
		const { t, remote } = await lateMove();
		t.actions.commit({ kind: 'setDeck', title: '둘' });
		t.actions.commit({ kind: 'setDeck', title: '하나' });
		await t.outside(remote, 'e');
		const number = Number(t.state.save.conflict);
		expect(t.planConflict(number)?.blocked).toBeTruthy();
		expect(t.saving.outside(number)).toMatchObject({ mine: { title: '하나' }, after: { title: '밖' } });
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
	});

	it.each(['저장 전', '저장 뒤', '앞뒤', '거절 뒤', '같은 이름의 장', '다른 장'] as const)('바깥을 고른 덱 제목과 같은 이름의 장 중 다시 쓴 것만 묻는다 (%s)', async (when) => {
		const original = { ...deck('abcd'), segments: [...deck('abcd').segments, segment('title')] };
		const t = await tab(original);
		const title = (title: string) => expect(t.actions.commit({ kind: 'setDeck', title })).toBe(true);
		title('하나');
		t.write('title', '하나');
		t.write('c', '1');
		const outside = { ...original, title: '바깥', segments: [...deck('abcd').segments, { ...segment('title'), props: { title: '바깥' } }] };
		await t.outside(outside, 'b');
		const number = Number(t.state.save.conflict);
		const picks = new Map([['setting:title', 'theirs'], ['slide:title', 'theirs']] as const);
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		expect(t.resolveConflict(number, picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		const after = t.sent;
		if (when === '저장 전' || when === '앞뒤') title('둘');
		if (when === '저장 전') title('하나');
		t.write('a', '1');
		await t.outside(after, 'c');
		if (when === '저장 뒤' || when === '거절 뒤') title('둘');
		if (when === '거절 뒤') {
			t.responses.push(new Response(null, { status: 422 }));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['setting:title', 'mine']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		}
		if (when === '같은 이름의 장') {
			t.write('title', '둘');
			t.write('title', '하나');
		} else if (when !== '저장 전' && when !== '다른 장') title('하나');
		await t.outside(after, 'c');
		const plan = t.planConflict(Number(t.state.save.conflict));
		const keys = when === '다른 장' ? [] : [when === '같은 이름의 장' ? 'slide:title' : 'setting:title'];
		expect(plan?.choices.map(({ key }) => key)).toEqual(keys);
		const mine = plan?.resolve(new Map(keys.map((key) => [key, 'mine'])));
		expect(mine?.title).toBe(keys.includes('setting:title') ? '하나' : '바깥');
		expect(mine?.segments.at(-1)?.props.title).toBe(keys.includes('slide:title') ? '하나' : '바깥');
		expect(plan?.resolve(new Map(keys.map((key) => [key, 'theirs'])))?.title).toBe('바깥');
	});

	it('여러 설정을 함께 다시 고치면 처음에 없던 값과 나중에 지운 값도 구분한다', async () => {
		const t = await tab({ ...deck('abcd'), type: { scale: 1.1 } });
		const mine = { kind: 'setDeck', pageFrame: true, type: null } as const;
		expect(t.actions.commit(mine)).toBe(true);
		t.write('c', '1');
		const outside = { ...deck('abcd'), pageFrame: false, type: { scale: 1.2 } };
		await t.outside(outside, 'b');
		const keys = ['setting:pageFrame', 'setting:type'];
		const theirs = new Map(keys.map((key) => [key, 'theirs'] as const));
		t.responses.push(new Response(null, { status: 503 }), read(outside, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), theirs)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.actions.commit({ kind: 'setDeck', pageFrame: null, type: { scale: 1.3 } })).toBe(true);
		await t.outside(t.sent, 'c');
		expect(t.actions.commit(mine)).toBe(true);
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ key }) => key).sort()).toEqual(keys);
		const picks = new Map(keys.map((key) => [key, 'mine'] as const));
		const picked = plan?.resolve(picks);
		expect(picked?.pageFrame).toBe(true);
		expect(picked).not.toHaveProperty('type');
		const savedFirst = t.sent;
		expect(plan?.resolve(theirs)).toEqual(savedFirst);
		t.responses.push(saved('d'));
		expect(t.resolveConflict(Number(t.state.save.conflict), picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(picked);
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(savedFirst);
	});

	it.each(['다른 판', '장면', '새 요청 거절', '다시 읽기 실패'] as const)('%s 뒤에는 앞선 합치기의 원문을 뒤늦게 읽어도 자동으로 확정하지 않는다', async (when) => {
		const { t, key, again } = await delayed();
		if (when === '다른 판') await t.outside(deck('aBCD'), 'd');
		else if (when === '장면') {
			t.responses.push(read(titled('가BCd'), 'c'));
			await t.saving.refresh('scenes');
		} else if (when === '다시 읽기 실패') {
			t.responses.push(new Response(null, { status: 503 }));
			await t.saving.reload(again);
		} else {
			t.responses.push(Response.json({ message: '거절' }, { status: 422 }));
			expect(t.resolveConflict(again, new Map([[key, 'mine']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		}
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
		await t.outside(titled('가BCd'), 'c');
		expect(t.state.save.conflict).not.toBeNull();
		expect(t.titles).toBe('가b다d');
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
	});

	it('다시 읽기를 고른 뒤 늦은 합치기 원문이 돌아오면 새로 연 덱에 합치기의 이력을 만들지 않는다', async () => {
		const { t, again } = await delayed();
		t.responses.push(read(titled('가BCd'), 'c'));
		await t.saving.reload(again);
		expect(t.titles).toBe('가BCd');
		expect(t.state.save).toMatchObject({ label: '저장됨', conflict: null, error: null });
		expect(t.step('undo')).toBe(false);
	});

	it('덮어쓰기가 412로 거절되면 앞서 보낸 합치기 원문이 돌아와도 새 충돌이다', async () => {
		const { t, again } = await delayed();
		t.responses.push(new Response(null, { status: 412 }), read(titled('가BCd'), 'c'));
		await t.saving.overwrite(again);
		expect(t.state.save.conflict).toBeGreaterThan(again);
		expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
		expect(t.titles).toBe('가b다d');
		expect(t.sent).toEqual(titled('가b다d'));
	});

	it.each([412, 503, 422])('합치기를 기다리다 덮어쓰기가 %i로 끝나면 먼저 저장된 판과 겹치는 장을 다시 고른다', async (status) => {
		const { t, again, key } = await delayed();
		const first = t.sent;
		t.responses.push(new Response(null, { status }));
		if (status === 412) t.responses.push(read(first, 'c'));
		if (status === 503) t.responses.push(read(deck('aBCd'), 'b'));
		await t.saving.overwrite(again);
		expect(t.sent).toEqual(titled('가b다d'));
		await t.outside(first, 'c');
		const number = Number(t.state.save.conflict);
		expect(t.saving.outside(number)).toMatchObject({ mine: titled('가b다d'), after: first });
		const plan = t.planConflict(number);
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual(titled('가B다d'));
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(first);
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		t.responses.push(saved('d'));
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(titled('가B다d'));
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(first);
	});

	it.each([1, 2])('내가 삭제하고 바깥에서 고친 장도 %i번째 합치기 뒤 덮어쓰기가 거절되면 다시 고른다', async (attempt) => {
		const t = await tab();
		t.write('a', '가');
		expect(t.actions.commit({ kind: 'remove', ids: ['c'] })).toBe(true);
		await t.outside(deck('aBCd'), 'b');
		t.responses.push(new Response(null, { status: 503 }), read(deck('aBCd'), 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['slide:c', 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		if (attempt === 2) {
			const first = t.sent;
			t.write('d', '라');
			await t.outside(first, 'c');
			t.responses.push(new Response(null, { status: 503 }), read(first, 'c'));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		}
		const earlier = t.sent;
		t.responses.push(new Response(null, { status: 412 }), read(earlier, 'd'));
		await t.saving.overwrite(Number(t.state.save.conflict));
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(plan?.resolve(new Map([['slide:c', 'mine']]))?.segments.map(({ id }) => id)).toEqual(['a', 'b', 'd']);
		expect(plan?.resolve(new Map([['slide:c', 'theirs']]))).toEqual(earlier);
	});

	it('늦은 저장을 확인한 뒤 덮어쓰기가 거절되면 새 바깥 편집과 그사이 되돌린 글도 지킨다', async () => {
		const { t, key } = await delayed();
		t.write('d', '라');
		await t.outside(t.sent, 'c');
		expect(t.planConflict(Number(t.state.save.conflict))?.resolve(new Map())).toEqual(titled('가BC라'));
		t.responses.push(new Response(null, { status: 412 }), read(titled('가ZCd'), 'd'));
		await t.saving.overwrite(Number(t.state.save.conflict));
		expect(t.sent).toEqual(titled('가b다라'));
		expect(t.planConflict(Number(t.state.save.conflict))?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		t.write('a', 'a');
		await t.outside(titled('가ZCd'), 'd');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual(titled('aZ다라'));
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(titled('aZC라'));
	});

	it.each(['재제출', '첫 조회', '뒤의 조회'] as const)('반대쪽을 고른 뒤 %s에서 덱이 사라지면 앞선 판이 돌아와도 승인 근거로 쓰지 않는다', async (when) => {
		for (const side of ['mine', 'theirs'] as const) {
			const { t, again, key } = await delayed(side);
			const first = t.sent;
			const missing = new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } });
			if (when === '재제출') t.responses.push(missing);
			else t.responses.push(new Response(null, { status: 503 }), when === '첫 조회' ? missing : read(deck('aBCd'), 'b'));
			expect(t.resolveConflict(again, new Map([[key, side === 'mine' ? 'theirs' : 'mine']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			if (when === '뒤의 조회') {
				t.responses.push(missing);
				await t.saving.refresh();
			}
			await t.outside(first, 'c');
			const number = Number(t.state.save.conflict);
			expect(t.saving.outside(number)).toMatchObject({ mine: titled('가b다d'), after: first });
			expect(t.saving.retryMergeFrom(number)).toBeNull();
			expect(t.planConflict(number)?.blocked).toBeTruthy();
			expect(t.resolveConflict(number, new Map())).toBeTruthy();
			t.write('d', '라');
			const changed = { ...first, title: '새 제목' };
			await t.outside(changed, 'd');
			const next = Number(t.state.save.conflict);
			expect(t.planConflict(next)?.blocked).toBeTruthy();
			expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
			if (side === 'mine') {
				t.responses.push(read(changed, 'd'));
				await t.saving.reload(next);
				expect(t.view.deck).toEqual(changed);
				expect(t.step('undo')).toBe(false);
			} else {
				t.responses.push(saved('e'));
				await t.saving.overwrite(next);
				expect(t.sent).toEqual(titled('가b다라'));
				expect(new Headers(t.requests.at(-1)?.headers).get('if-match')).toBe(tag('d'));
			}
			expect(t.state.save.label).toBe('저장됨');
		}
	});

	it.each([412, 503] as const)('404로 무효가 된 뒤 새로 합친 요청이 %i여도 옛 요청이 먼저 도착할 수 있다', async (status) => {
		const { t, again, key } = await delayed();
		const first = t.sent;
		t.responses.push(new Response(null, { status: 404 }));
		expect(t.resolveConflict(again, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		await t.outside(deck('aBCd'), 'b');
		const number = Number(t.state.save.conflict);
		expect(t.saving.retryMergeFrom(number)).toBeNull();
		t.responses.push(new Response(null, { status }), read(first, 'c'));
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeTruthy();
		expect(t.titles).toBe('가b다d');
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
	});

	it('덮어쓰기 응답을 잃은 뒤 합치기를 새로 고르면 늦게 도착한 덮어쓰기가 그 선택을 대신하지 않는다', async () => {
		const { t, number, key } = await conflict();
		t.responses.push(new Response(null, { status: 503 }), read(deck('aBCd'), 'b'));
		await t.saving.overwrite(number);
		const first = t.sent;
		t.responses.push(read(deck('aBCd'), 'b'), new Response(null, { status: 412 }), read(deck('aBCd'), 'b'));
		await t.saving.retry();
		t.responses.push(new Response(null, { status: 412 }), read(first, 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
	});

	/** 제목 또는 d를 바깥 것으로 고르고 응답을 잃었다. */
	async function lateField(key: 'setting:title' | 'slide:d') {
		const t = await tab();
		const value = (deck?: DeckJson | null) => key === 'setting:title' ? deck?.title : deck?.segments[3].props.title;
		const edit = (title: string) => key === 'setting:title' ? t.actions.commit({ kind: 'setDeck', title }) : t.write('d', title);
		const remote = key === 'setting:title' ? deck('abcd', '밖') : titled('abc밖');
		expect(edit('하나')).toBe(true);
		t.write('c', '1');
		await t.outside(remote, 'b');
		t.responses.push(new Response(null, { status: 503 }), read(remote, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		return { t, value, edit, first: t.sent };
	}

	it.each(['setting:title', 'slide:d'] as const)('바깥이 처음 값으로 되돌린 %s을 승인한 저장도 늦으면 다시 쓴 내 값만 묻는다', async (key) => {
		const { t, edit, first } = await lateField(key);
		t.write('c', '2');
		await t.outside(first, 'c');
		const reverted = titled('ab1d');
		await t.outside(reverted, 'd');
		t.responses.push(new Response(null, { status: 503 }), read(reverted, 'd'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.sent).toEqual(titled('ab2d'));
		t.write('a', 'A');
		await t.outside(t.sent, 'e');
		expect(t.planConflict(Number(t.state.save.conflict))?.resolve(new Map())).toEqual(titled('Ab2d'));
		expect(edit('둘')).toBe(true);
		expect(edit('하나')).toBe(true);
		await t.outside(t.sent, 'e');
		const number = Number(t.state.save.conflict);
		const plan = t.planConflict(number);
		expect(plan?.choices.map((choice) => choice.key)).toEqual([key]);
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(titled('Ab2d'));
		const mine = t.view.deck;
		expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual(mine);
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		t.responses.push(saved('f'));
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(mine);
	});

	it('앞선 제목이 먼저 저장되어 412를 받고 조회에서 삭제를 확인하면 복원 뒤에도 새 승인이 필요하다', async () => {
		const { t, first } = await lateField('setting:title');
		t.responses.push(new Response(null, { status: 412 }), new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } }));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([['setting:title', 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		await t.outside(first, 'c');
		const number = Number(t.state.save.conflict);
		expect(t.saving.outside(number)).toMatchObject({ mine: { title: '하나' }, after: { title: '밖' } });
		expect(t.planConflict(number)?.blocked).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
	});

	it.each(['setting:title', 'slide:d'] as const)('두 번째 합치기도 늦게 저장되거나 덮어쓰기가 거절되면 다시 쓴 %s을 묻는다', async (key) => {
		for (const how of ['합치기', '덮어쓰기']) {
			const { t, value, edit, first } = await lateField(key);
			t.write('a', '1');
			await t.outside(first, 'c');
			if (how === '합치기') {
				t.write('b', '1');
				t.responses.push(new Response(null, { status: 503 }), read(first, 'c'));
				expect(t.resolveConflict(Number(t.state.save.conflict), new Map())).toBeNull();
				expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			} else {
				t.responses.push(new Response(null, { status: 422 }));
				await t.saving.overwrite(Number(t.state.save.conflict));
			}
			expect(edit('둘')).toBe(true);
			expect(edit('하나')).toBe(true);
			const remote = structuredClone(how === '합치기' ? t.sent : first);
			if (how === '덮어쓰기') remote.segments[1].props.title = 'B';
			await t.outside(remote, 'd');
			const plan = t.planConflict(Number(t.state.save.conflict));
			expect(plan?.choices.map(({ key }) => key)).toEqual([key]);
			expect(value(plan?.resolve(new Map([[key, 'mine']])))).toBe('하나');
			expect(value(plan?.resolve(new Map([[key, 'theirs']])))).toBe('밖');
		}
	});

	it.each(['setting:title', 'slide:d'] as const)('두 번째 응답을 잃은 뒤 %s의 비교 기준이 달라져도 마지막에 고른 바깥과 먼저 저장된 값을 비교한다', async (key) => {
		for (const status of [412, 503]) {
			const { t, value, edit, first } = await lateField(key);
			t.write('a', '1');
			await t.outside(first, 'c');
			expect(edit('둘')).toBe(true);
			t.responses.push(new Response(null, { status: 503 }), read(first, 'c'));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'mine']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			const second = t.sent;
			expect(edit('하나')).toBe(true);
			t.write('b', '1');
			const number = Number(t.state.save.conflict);
			expect(t.saving.retryMergeFrom(number)).toBeNull();
			t.responses.push(new Response(null, { status }), read(second, 'd'));
			expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			const plan = t.planConflict(Number(t.state.save.conflict));
			expect(plan?.choices.map(({ key }) => key)).toEqual([key]);
			const mine = plan?.resolve(new Map([[key, 'mine']]));
			expect(value(mine)).toBe('밖');
			expect(mine?.segments[1].props.title).toBe('1');
			expect(value(plan?.resolve(new Map([[key, 'theirs']])))).toBe('둘');
			expect(value(t.view.deck)).toBe('하나');
		}
	});

	/** 먼저 보낸 내 선택은 아직 도착하지 않았다. 직후 고른 바깥 판은 파일과 같아서 확인해도 태그가 바뀌지 않는다. */
	async function sameTag(status: 204 | 503 = 204, missing = false) {
		const t = await tab();
		t.write('c', '다');
		const latest = deck('abCd');
		await t.outside(latest, 'b');
		const first = Number(t.state.save.conflict);
		const key = t.planConflict(first)?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		t.responses.push(new Response(null, { status: 503 }), read(latest, 'b'));
		expect(t.resolveConflict(first, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		const earlier = t.sent;
		if (missing) {
			t.responses.push(new Response(null, { status: 404 }));
			expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'mine']]))).toBeNull();
			expect(await t.actions.saved(new AbortController().signal)).toBe(false);
			await t.outside(latest, 'b');
		}
		if (status === 204) t.responses.push(saved('b'));
		else t.responses.push(new Response(null, { status }), read(latest, 'b'));
		expect(t.resolveConflict(Number(t.state.save.conflict), new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.view).toMatchObject({ deck: latest, savedTag: tag('b') });
		expect(t.state.canUndo).toBe(false);
		return { t, key, earlier, latest };
	}

	it.each([204, 503] as const)('404 뒤 같은 판을 다시 골라 %i로 확인해도 그 전에 보낸 다른 선택은 늦게 저장될 수 있다', async (status) => {
		const { t, key, earlier, latest } = await sameTag(status, true);
		await t.outside(earlier, 'c');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual(latest);
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(earlier);
		expect(t.view.deck).toEqual(latest);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(3);
	});

	it.each([[204, 'mine'], [503, 'mine'], [204, 'theirs']] as const)('태그가 그대로인 %i 뒤 앞선 선택이 저장되면 다시 묻고 %s를 저장한다', async (status, side) => {
		const { t, key, earlier, latest } = await sameTag(status);
		await t.outside(latest, 'b');
		await t.saving.heard(tag('b'));
		expect(t.state.save.conflict).toBeNull();
		t.responses.push(read(earlier, 'c'));
		await t.saving.heard(tag('c'));
		const number = Number(t.state.save.conflict);
		await t.outside(earlier, 'c');
		expect(t.view.deck).toEqual(latest);
		expect(t.saving.outside(number, 'merge')).toEqual({ before: deck('abcd'), mine: latest, after: earlier, reselected: true });
		expect(t.planConflict(number)?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(t.saving.retryMergeFrom(number)).toBeNull();
		expect(t.resolveConflict(number, new Map())).toBeTruthy();
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
		t.responses.push(saved(side === 'mine' ? 'd' : 'c'));
		expect(t.resolveConflict(number, new Map([[key, side]]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(new Headers(t.requests.at(-1)?.headers).get('if-match')).toBe(tag('c'));
		expect(t.sent).toEqual(side === 'mine' ? latest : earlier);
		expect(t.step('undo')).toBe(side === 'mine');
		expect(t.view.deck).toEqual(earlier);
		if (side === 'mine') {
			expect(t.step('redo')).toBe(true);
			expect(t.view.deck).toEqual(latest);
		}
	});

	it.each([204, 503] as const)('태그가 그대로인 %i 뒤 앞선 선택 위에 덱 제목까지 바뀌면 어느 쪽을 골라도 새 제목을 남긴다', async (status) => {
		const { t, key, earlier, latest } = await sameTag(status);
		const title = '바깥에서 다시 고친 제목';
		const after = { ...earlier, title };
		await t.outside(after, 'c');
		const plan = t.planConflict(Number(t.state.save.conflict));
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([['c']]);
		expect(plan?.resolve(new Map([[key, 'mine']]))).toEqual({ ...latest, title });
		expect(plan?.resolve(new Map([[key, 'theirs']]))).toEqual(after);
		expect(t.view.deck).toEqual(latest);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(2);
	});

	it.each(['새 편집', '저장 중', '되돌림'])('태그가 같은 합치기 뒤 %s 상태에서 앞선 선택이 도착해도 초안을 덮거나 저절로 보내지 않는다', async (when) => {
		const { t, key, earlier } = await sameTag();
		t.write('d', '라');
		if (when === '되돌림') t.step('undo');
		if (when === '저장 중') {
			t.responses.push(new Response(null, { status: 412 }), read(earlier, 'c'));
			await t.saving.flush();
		} else await t.outside(earlier, 'c');
		const current = Number(t.state.save.conflict);
		const mine = titled(when === '되돌림' ? 'abCd' : 'abC라');
		expect(t.view.deck).toEqual(mine);
		expect(t.planConflict(current)?.resolve(new Map([[key, 'mine']]))).toEqual(mine);
		expect(t.requests.filter(({ method }) => method === 'PUT')).toHaveLength(when === '저장 중' ? 3 : 2);
	});

	it.each(['바깥 변경', '장면', '삭제', '다시 열기'])('%s 뒤에는 이전에 미확인한 원문과 같아도 새 덱으로 읽는다', async (when) => {
		const { t, earlier, latest } = await sameTag();
		if (when === '다시 열기') {
			t.dispose();
			const fresh = await tab('abCd');
			await fresh.outside(earlier, 'c');
			expect(fresh.view.deck).toEqual(earlier);
			expect(fresh.state.save.conflict).toBeNull();
			return;
		}
		if (when === '바깥 변경') await t.outside(deck('abCD'), 'd');
		else {
			t.responses.push(when === '장면' ? read(latest, 'b') : new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } }));
			await t.saving.refresh(when === '장면' ? 'scenes' : undefined);
		}
		await t.outside(earlier, 'c');
		expect(t.view.deck).toEqual(earlier);
		expect(t.state.save.conflict).toBeNull();
	});

	it.each(['다시 읽기', '덮어쓰기'])('저장된 선택을 다시 물을 때 %s는 지금 읽은 태그와 직전 저장본을 따른다', async (action) => {
		const { t, earlier, latest } = await sameTag();
		await t.outside(earlier, 'c');
		const number = Number(t.state.save.conflict);
		expect(t.saving.outside(number)).toMatchObject({ mine: latest, after: earlier });
		if (action === '다시 읽기') {
			t.responses.push(read(earlier, 'c'));
			await t.saving.reload(number);
			expect(t.view.deck).toEqual(earlier);
		} else {
			t.responses.push(saved('d'));
			await t.saving.overwrite(number);
			expect(t.sent).toEqual(latest);
			expect(new Headers(t.requests.at(-1)?.headers).get('if-match')).toBe(tag('c'));
		}
		expect(t.state.save.conflict).toBeNull();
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
		if (when === '앞 판') {
			expect(t.state.save.error).toContain('저장 결과를 확인하지 못했습니다.');
			await t.outside(deck('aBCd'), 'b');
			expect(t.state.save.error).toContain('저장 결과를 확인하지 못했습니다.');
			expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
		}
		const again = Number(t.state.save.conflict);
		expect(again).toBeGreaterThan(number);
		const plan = t.planConflict(again);
		expect(plan?.blocked).toBeUndefined();
		t.responses.push(saved('d'));
		expect(t.resolveConflict(again, new Map(plan?.choices.map(({ key }) => [key, 'theirs'])))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.sent).toEqual(titled('aBC라'));
		expect(new Headers(t.requests.at(-1)?.headers).get('if-match')).toBe(tag(when === '앞 판' ? 'b' : 'c'));
	});

	it('응답 유실 뒤 저장 여부가 불분명하면 멈추고 보낸 편집이 없음을 확인한 뒤에 다시 고르게 한다', async () => {
		const { t, number, key } = await conflict();
		// 앞 판에는 'a', 합친 판에는 '가'인데 지금은 'A'다. 앞 저장이 반영된 뒤에 다시 고쳤는지 모른다.
		t.responses.push(new Response(null, { status: 503 }), read(deck('ABCD'), 'c'));
		expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		expect(t.planConflict(Number(t.state.save.conflict))?.blocked).toBeTruthy();
		await t.outside(deck('aBCD'), 'd');
		expect(t.planConflict(Number(t.state.save.conflict))?.choices.map(({ ids }) => ids)).toEqual([['c']]);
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

describe('응답이 끊긴 요청의 뒤늦은 저장', () => {
	/** 첫 요청의 답을 잃었고 다시 읽어 보아도 처음 판이다. 요청이 뒤에 도착할 수 있다. */
	async function lost() {
		const t = await tab();
		t.write('a', '가');
		t.responses.push(new Response(null, { status: 503 }), read(deck('abcd'), 'a'));
		await t.saving.flush();
		expect(t.state.save.label).toBe('저장 못 함');
		return t;
	}

	/** 지금 판에서 실제로 겹친 한 장만 골라 저장한다. */
	async function pick(t: Awaited<ReturnType<typeof tab>>, id: string, digit: string) {
		const number = t.state.save.conflict;
		if (number === null) throw new Error('겹친 편집을 물어야 한다');
		const plan = t.planConflict(number);
		expect(plan?.blocked).toBeUndefined();
		expect(plan?.choices.map(({ ids }) => ids)).toEqual([[id]]);
		const key = plan?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		t.responses.push(saved(digit));
		expect(t.resolveConflict(number, new Map([[key, 'mine']]))).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
	}

	it('되돌려 저장됨이 된 뒤 늦게 저장된 글을 바깥의 편집으로 되살리지 않는다', async () => {
		const t = await lost();
		expect(t.step('undo')).toBe(true);
		t.responses.push(read(deck('abcd'), 'a'));
		await t.saving.retry();
		expect(t.state.save.label).toBe('저장됨');
		t.write('d', '라');
		t.responses.push(new Response(null, { status: 412 }), read(titled('가bcd'), 'b'), saved('c'));
		await t.saving.flush();
		expect(t.titles).toBe('abc라');
		expect(t.sent).toEqual(titled('abc라'));
		expect(t.state.save.label).toBe('저장됨');
	});

	it('앞서 보낸 편집이 바깥에 없다고 가릴 수 있으면 겹친 한 장만 고른다', async () => {
		const t = await lost();
		t.write('c', '다');
		await t.outside(deck('abCd'), 'b');
		await pick(t, 'c', 'c');
		expect(t.sent).toEqual(titled('가b다d'));
	});

	it.each(['가', '나'])('같은 판에 두 번 보냈을 때 늦게 들어온 %s에서부터 견준다', async (late) => {
		const t = await lost();
		t.write('a', '나');
		t.responses.push(read(deck('abcd'), 'a'), new Response(null, { status: 503 }), read(deck('abcd'), 'a'));
		await t.saving.retry();
		expect(t.sent).toEqual(titled('나bcd'));
		t.write('a', 'a');
		t.write('c', '다');
		await t.outside(titled(late + 'bCd'), 'b');
		expect(t.saving.outside(Number(t.state.save.conflict))?.before).toEqual(titled(late + 'bcd'));
		await pick(t, 'c', 'c');
		expect(t.sent).toEqual(titled('ab다d'));
	});

	it('앞 판에 보낸 요청의 응답 유실은 이미 다른 판에 얹은 뒤의 충돌을 막지 않는다', async () => {
		const t = await tab();
		t.write('a', '가');
		t.responses.push(new Response(null, { status: 503 }), read(deck('aBcd'), 'b'),
			new Response(null, { status: 412 }), read(deck('ABcd'), 'c'));
		await t.saving.flush();
		expect(t.saving.outside(Number(t.state.save.conflict))?.before).toEqual(deck('aBcd'));
		await pick(t, 'a', 'd');
		expect(t.sent).toEqual(titled('가Bcd'));
	});

	it.each(['직후', '다음 조회'] as const)('다른 초안에서 같은 결과를 보낸 뒤 더 고치면 %s에 원문을 읽어도 기준을 단정하지 않는다', async (when) => {
		const t = await tab();
		t.write('a', '가');
		t.write('c', '다');
		await t.outside(deck('abCd'), 'b');
		for (const title of ['다', '셋']) {
			if (title !== '다') t.write('c', title);
			const number = Number(t.state.save.conflict);
			const key = t.planConflict(number)?.choices[0]?.key;
			if (!key) throw new Error('고를 슬라이드가 없다');
			const immediate = when === '직후' && title === '셋';
			const reading = Promise.withResolvers<Response>();
			t.responses.push(new Response(null, { status: 503 }), immediate ? reading.promise : read(deck('abCd'), 'b'));
			expect(t.resolveConflict(number, new Map([[key, 'theirs']]))).toBeNull();
			const done = t.actions.saved(new AbortController().signal);
			if (immediate) {
				await vi.waitFor(() => expect(t.requests).toHaveLength(6));
				expect(t.write('d', '라')).toBe(true);
				reading.resolve(read(titled('가bCd'), 'c'));
			}
			expect(await done).toBe(false);
			expect(t.sent).toEqual(titled('가bCd'));
			if (!immediate) expect(t.state.save.error).toContain('저장 결과를 확인하지 못했습니다.');
			if (title === '셋') expect(t.saving.retryMergeFrom(Number(t.state.save.conflict))).toBeNull();
		}
		if (when === '다음 조회') {
			expect(t.write('d', '라')).toBe(true);
			expect(t.step('undo')).toBe(true);
			await t.outside(titled('가bCd'), 'c');
		}
		expect(t.planConflict(Number(t.state.save.conflict))?.blocked).toBeTruthy();
		expect(t.titles).toBe(when === '직후' ? '가b셋라' : '가b셋d');
	});

	it('판단할 수 없던 앞 저장이 들어 있는 판을 다시 읽으면 그 판에서부터 합쳐 되돌린 글은 되살리지 않는다', async () => {
		const t = await lost();
		t.step('undo');
		t.write('c', '다');
		await t.outside(deck('AbCd'), 'b');
		const blocked = Number(t.state.save.conflict);
		expect(t.planConflict(blocked)?.blocked).toBeTruthy();
		await t.outside(titled('가bCd'), 'c');
		expect(t.planConflict(blocked)).toBeNull();
		expect(t.saving.outside(Number(t.state.save.conflict))?.before).toEqual(titled('가bcd'));
		await pick(t, 'c', 'd');
		expect(t.sent).toEqual(titled('ab다d'));
	});

	it('실패한 합치기를 거절당한 뒤에도 처음 합친 판이 늦게 들어오면 그사이 되돌린 편집을 지킨다', async () => {
		const t = await tab();
		t.write('a', '가');
		t.write('c', '다');
		await t.outside(deck('abCd'), 'b');
		const first = Number(t.state.save.conflict);
		const key = t.planConflict(first)?.choices[0]?.key;
		if (!key) throw new Error('고를 슬라이드가 없다');
		const picks = new Map([[key, 'theirs' as const]]);
		t.responses.push(new Response(null, { status: 503 }), read(deck('abCd'), 'b'));
		expect(t.resolveConflict(first, picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		t.write('a', 'a');
		t.write('d', '라');
		t.responses.push(new Response(null, { status: 412 }), read(titled('가bCd'), 'c'));
		expect(t.resolveConflict(Number(t.state.save.conflict), picks)).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(false);
		const number = Number(t.state.save.conflict);
		expect(t.saving.outside(number)?.before).toEqual(titled('가b다d'));
		expect(t.planConflict(number)?.resolve(new Map())).toEqual(titled('abC라'));
		// 다른 탭에서 '가'를 다시 고쳐도 늦게 저장된 것을 이미 확인했으니 그때의 내 덱에서부터 고른다.
		await t.outside(deck('AbCd'), 'd');
		await pick(t, 'a', 'e');
		expect(t.sent).toEqual(titled('abC라'));
	});

	it('덮어쓰기의 답을 잃으면 덮으려던 판을 기준으로 저장 여부를 가린다', async () => {
		const t = await tab();
		t.write('a', '가');
		await t.outside(deck('Abcd'), 'b');
		t.responses.push(new Response(null, { status: 503 }), read(titled('외bcd'), 'c'));
		await t.saving.overwrite(Number(t.state.save.conflict));
		expect(t.planConflict(Number(t.state.save.conflict))?.blocked).toBeTruthy();
		t.step('undo');
		t.write('c', '다');
		await t.outside(titled('가bCd'), 'd');
		await pick(t, 'c', 'e');
		expect(t.sent).toEqual(titled('ab다d'));
	});
});

it('내가 편집한 중에 새 설정만 바뀌면 함께 담았다고 알리고 저장·실행 취소 뒤에도 남긴다', async () => {
	const t = await tab();
	t.write('c', '내');
	const outside = { ...deck('abcd'), language: 'en' as const, footer: { text: '첫 발표' }, firstPage: 2 };
	await t.outside(outside, 'b');
	expect(t.merged).toHaveBeenCalledWith('다른 곳에서 바뀐 것을 함께 담았습니다. 언어, 바닥글, 첫 쪽 번호 바뀜');
	await t.save('c');
	expect(t.sent).toEqual({ ...outside, segments: titled('ab내d').segments });
	expect(t.step('undo')).toBe(true);
	expect(t.view.deck).toEqual(outside);
});
