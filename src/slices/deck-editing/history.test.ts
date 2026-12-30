/** 이력의 말과 때, 목록 읽기, 판 열기. 되돌리기 전에 읽는 글이라 되돌린 뒤의 덱과 같은 것을 말해야 한다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeckDifference } from './deck-difference.wire.ts';
import type { Peek } from './editor.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import {
	clockIn, closedReason, createDeckHistory, currentCommit, restoring, versionNote, versionTitle, type HistoryState
} from './history.client.ts';
import { readHistory, type DeckVersion } from './history.wire.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import type { DeckSaveState } from './save.client.ts';

const none: DeckDifference = { added: [], removed: [], changed: [], moved: [], settings: [] };
const oid = (n: number) => String(n).padStart(40, '0');
const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const photo = (digit: string) => 'media:' + digit.repeat(64);
const version = (n: number, change: Partial<DeckVersion> = {}): DeckVersion =>
	({ commit: oid(n), tag: tag('a'), at: 0, from: 0, count: 1, by: null, kind: 'save', difference: { ...none, changed: ['a'] }, ...change });

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '', scenes: {}, themes: { day: { css: '', fonts: [] } },
	sceneMetas: { scenes: [{
		id: 'title', version: 1, name: '제목', kind: 'continuous', fields: { title: { kind: 'text', label: '제목', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: true, variantOf: null
	}] }
};
const segment = (id: string, change: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...change });
const deck = (segments: SegmentJson[], change: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'demo', title: '책', canvas: { w: 1280, h: 720 }, theme: 'day', segments, ...change });
const now = deck([segment('a'), segment('b'), segment('c')]);
const past = deck([segment('a'), segment('b', { notes: '처음' }), segment('d')]);
/** 내 제목과 겹쳐 묻게 되는 바깥 판 */
const retitled: DeckJson = { ...past, title: '바깥 제목' };

it('저장한 사람을 적지 않던 허브의 답도 이름 없는 목록으로 읽는다', () => {
	expect(readHistory({ versions: [{ ...version(1), by: undefined }, version(2, { by: '홍길동' })], more: null })?.versions.map(({ by }) => by)).toEqual([null, '홍길동']);
});

describe('때와 말', () => {
	const at = (text: string) => Date.parse(text);

	it('보는 기기의 시간대로 때와 날을 적고, 오늘과 어제도 그 시간대로 가른다', () => {
		const seoul = clockIn('Asia/Seoul');
		const york = clockIn('America/New_York');
		const saved = at('2026-12-23T16:14:00Z');
		const today = at('2026-12-24T03:00:00Z');
		expect([seoul.time(saved), seoul.day(saved, today), seoul.full(saved, today)]).toEqual(['01:14', '오늘', '12월 24일 01:14']);
		expect([york.time(saved), york.day(saved, today), york.full(saved, today)]).toEqual(['11:14', '오늘', '12월 23일 11:14']);
		expect(york.day(at('2026-12-23T04:59:00Z'), today)).toBe('어제');
		expect(york.day(at('2026-12-22T04:59:00Z'), today)).toBe('12월 21일 (월)');
		expect([seoul.key(saved) === seoul.key(today), york.key(saved) === york.key(today)]).toEqual([true, true]);
	});

	it('시계를 바꾸는 날에도 어제는 하루 앞이고, 다른 해는 해를 적는다', () => {
		const york = clockIn('America/New_York');
		// 11월 1일은 25시간이다. 24시간을 빼면 같은 날이 된다
		expect(york.day(at('2026-10-31T16:00:00Z'), at('2026-11-02T04:30:00Z'))).toBe('어제');
		expect(york.day(at('2025-12-23T16:00:00Z'), at('2026-12-24T16:00:00Z'))).toBe('2025년 12월 23일 (화)');
		expect(york.full(at('2025-12-23T16:00:00Z'), at('2026-12-24T16:00:00Z'))).toBe('2025년 12월 23일 11:00');
	});

	it('셋까지는 첫 구간의 이름을, 그보다 많으면 수를 적고, 덮어쓰기 창과 같은 말을 쓴다', () => {
		const names = new Map([['a', '첫 장'], ['b', '아주 길어서 한 줄에 다 들어가지 않는 두 번째 구간의 제목']]);
		const title = (difference: DeckDifference | null, change: Partial<DeckVersion> = {}) =>
			versionTitle(version(1, { difference, ...change }), (id) => names.get(id));
		expect(title({ ...none, changed: ['a'] })).toBe('「첫 장」 고침');
		expect(title({ ...none, changed: ['b', 'a', 'c'] })).toBe('「아주 길어서 한 줄에 다 들어가지 않는 두 번째…」 외 2장 고침');
		expect(title({ ...none, changed: ['a', 'b', 'c', 'd'], added: ['e'], moved: ['a'] })).toBe('슬라이드 4장 고침 · 1장 더함 · 「첫 장」 옮김');
		expect(title({ ...none, removed: ['a', 'b'], settings: ['theme', 'canvas'] })).toBe('「첫 장」 외 1장 뺌 · 테마, 화면 비율 바꿈');
	});

	it('버전을 바꾼 구간은 고친 것과 가르고, 보이는 모습이 그대로면 목록만 바뀌었다고 적는다', () => {
		const titled = (takes: DeckDifference['takes']) =>
			versionTitle(version(1, { difference: { ...none, changed: ['a', 'b', 'c'], ...(takes && { takes }) } }), (id) => ({ a: '첫 장', b: '둘째 장' })[id]);
		expect(titled(undefined)).toBe('「첫 장」 외 2장 고침');
		expect(titled([{ id: 'a', look: true }, { id: 'b', look: false }])).toBe('슬라이드 1장 고침 · 「첫 장」 버전 바꿈 · 「둘째 장」 버전 목록 바꿈');
	});

	it('달라진 것을 적을 수 없는 판은 종류를 적고 아랫줄에 되풀이하지 않는다', () => {
		const saved = version(1, { kind: 'files', difference: none, count: 3, from: at('2026-12-24T01:08:00Z'), at: at('2026-12-24T01:20:00Z') });
		const seoul = clockIn('Asia/Seoul');
		expect([versionTitle(saved, () => undefined), versionNote(saved, seoul)]).toEqual(['파일로 고침', '3번 · 10:08부터']);
		expect(versionTitle({ ...saved, kind: 'undelete', difference: null }, () => undefined)).toBe('덱을 되돌림');
		expect(versionNote({ ...saved, difference: { ...none, changed: ['a'] } }, seoul)).toBe('파일로 고침 3번 · 10:08부터');
		expect(versionNote(version(1), seoul)).toBe('편집기에서 저장');
		expect(versionNote({ ...saved, by: '홍길동' }, seoul)).toBe('홍길동 · 3번 · 10:08부터');
		expect(versionNote(version(1, { difference: null }), seoul)).toBe('');
	});

	it.each([
		['save', '편집기에서 저장'], ['files', '파일로 고침'], ['create', '덱을 만듦'], ['copy', '덱을 복제함'],
		['move', '다른 덱으로 슬라이드를 옮김'], ['unmove', '옮긴 슬라이드를 되돌림'], ['delete', '덱을 삭제함'], ['undelete', '덱을 되돌림'],
		['restore', '이력에서 되돌림'], ['merge', '실험을 합침'], ['other', '허브 밖의 변경']
	] as const)('%s 판은 「%s」이다', (kind, word) => {
		expect(versionNote(version(1, { kind }), clockIn('UTC'))).toBe(word);
	});
});

describe('되돌리면 달라지는 것과 되돌릴 수 없는 까닭', () => {
	const save: DeckSaveState = { label: '저장됨', pending: 0, writable: true, readOnly: false, conflict: null, hold: null, error: null };
	const peek = (change: Partial<Peek> = {}): Peek =>
		({ deck: past, commit: oid(2), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [], ...change });
	const look = (viewed: string | null, change: Partial<Peek> = {}, state: Partial<DeckSaveState> = {}, offline = false, current = now) => {
		const then = peek(change);
		const found = restoring({
			segment: then.deck.segments.find(({ id }) => id === viewed) ?? null, generation, peek: { ...then, now: current }
		}, { ...save, ...state }, offline);
		return [found?.text, found?.deck?.kind, found?.segment?.kind];
	};

	it('덱 설정만 바뀐 판도 바뀌는 설정을 적고 전체 복원을 연다', () => {
		const then = { ...now, language: 'ko' as const, firstPage: 2 };
		expect(look('a', { deck: then })).toEqual([expect.stringContaining('언어, 첫 쪽 번호 설정이 바뀝니다'), 'restoreDeck', undefined]);
	});

	it('바뀌고 돌아오고 빠지고 옮겨지는 수와 설정을 한 문장으로 적는다', () => {
		expect(look('b')).toEqual(['되돌리면 슬라이드 1장이 바뀌고 1장이 돌아오고 1장이 빠집니다.', 'restoreDeck', 'restoreSegment']);
		expect(look('a', { deck: deck([segment('b'), segment('a'), segment('c')], { title: '옛 책', theme: 'day' }) })[0])
			.toBe('되돌리면 슬라이드 1장의 순서가 바뀌고 덱 제목 설정이 바뀝니다. 이 슬라이드는 지금 덱과 같습니다.');
		expect(look('a', { deck: { ...now, canvas: { w: 1280, h: 800 }, type: { scale: 1.2 } } })[0])
			.toBe('되돌리면 화면 비율, 덱 전체 글자 설정이 바뀝니다.');
	});

	it('버전 목록만 달라진 구간은 모습이 바뀌는 구간과 가르고, 하나만 되돌릴 수 있다', () => {
		const takes: SegmentJson['takes'] = [
			{ id: 'old', name: '버전 1', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '옛 글' }, beats: [] }, { id: 'new', name: '버전 2', use: true }
		];
		expect(look('a', { deck: deck([segment('a', { takes }), segment('b', { notes: '처음' }), segment('c')]) }))
			.toEqual(['되돌리면 슬라이드 1장이 바뀌고 1장의 버전 목록이 바뀝니다.', 'restoreDeck', 'restoreSegment']);
	});

	it('지금 판과 같으면 두 단추를 모두 끈다', () => {
		expect(look('a', { deck: { ...now } })).toEqual(['지금 덱과 내용이 같습니다.', undefined, undefined]);
	});

	it('이어진 구간이라 하나만 되돌릴 수 없으면 누르기 전에 까닭을 적고 덱 전체는 되돌릴 수 있다', () => {
		const pair = (title: string) => deck(['a', 'b'].map((id) => segment(id, { props: { title }, part: 'pair' })));
		expect(look('a', { deck: pair('옛 글') }, {}, false, pair('새 글')))
			.toEqual(['되돌리면 슬라이드 2장이 바뀝니다. 이어진 슬라이드는 함께 되돌려야 합니다.', 'restoreDeck', undefined]);
	});

	it('빠진 구간이나 테마 때문에 전체로 되돌릴 수 없어도 보이는 구간은 되돌릴 수 있다', () => {
		expect(look('b', { blocked: '까닭입니다.' })).toEqual(['까닭입니다.', undefined, 'restoreSegment']);
	});

	it('이 작업 공간에 없는 매체를 쓰는 구간은 되돌리지 않고, 다른 구간은 되돌릴 수 있다', () => {
		const then = deck([segment('a', { props: { title: photo('7') } }), segment('b', { notes: '처음' }), segment('c')]);
		const blocked = '이 판의 그림이 없습니다.';
		expect(look('a', { deck: then, blocked, unregistered: [photo('7')] }))
			.toEqual([blocked + ' 이 슬라이드의 그림이나 영상이 여기에 없습니다.', undefined, undefined]);
		expect(look('b', { deck: then, blocked, unregistered: [photo('7')] })).toEqual([blocked, undefined, 'restoreSegment']);
		expect(look('a', { deck: then, blocked, unregistered: null })[2]).toBeUndefined();
		expect(look('b', { deck: then, blocked, unregistered: null })[2]).toBe('restoreSegment');
	});

	it('장면이 없는 구간은 알리고 되돌릴 수 있게 둔다', () => {
		const lost = segment('b', { scene: 'gone', props: {} });
		expect(look('b', { deck: { ...now, segments: [segment('a'), lost, segment('c')] } }))
			.toEqual(['되돌리면 슬라이드 1장이 바뀝니다. 컴포넌트가 없는 슬라이드 1장은 되돌려도 그려지지 않습니다.', 'restoreDeck', 'restoreSegment']);
	});

	it('옛 장면 코드에 묶인 장면이 아직 지어지지 않았으면 되돌린 뒤에 보인다고 알린다', () => {
		const old = segment('b', { scene: 'title@' + oid(7) });
		expect(look('b', { deck: { ...now, segments: [segment('a'), old, segment('c')] } })[0])
			.toBe('되돌리면 슬라이드 1장이 바뀝니다. 이전 컴포넌트로 그리는 슬라이드 1장은 되돌린 뒤에 보입니다.');
	});

	it.each<[string, Partial<DeckSaveState>, boolean, string]>([
		['충돌', { conflict: 3 }, false, '다른 곳에서 바뀐 내용을 먼저 확인해야 되돌릴 수 있습니다.'],
		['읽기 전용', { writable: false, readOnly: true }, false, '읽기 전용이라 되돌릴 수 없습니다.'],
		['저장 실패', { error: '저장하지 못했습니다.' }, false, '지금 덱을 저장하지 못해 되돌릴 수 없습니다.'],
		['저장 잠김', { writable: false, hold: '잠겼습니다.' }, false, '지금 덱을 저장하지 못해 되돌릴 수 없습니다.'],
		['다른 덱과 함께 바꾸는 중', { writable: false, pending: 1 }, false, '지금 덱을 저장하는 중이라 아직 되돌릴 수 없습니다.'],
		['끊김', {}, true, '연결이 끊겨 되돌릴 수 없습니다.']
	])('%s이면 이력은 보이되 두 단추를 끄고 까닭을 적는다', (_, state, offline, reason) => {
		expect(look('b', {}, state, offline)).toEqual(['되돌리면 슬라이드 1장이 바뀌고 1장이 돌아오고 1장이 빠집니다. ' + reason, undefined, undefined]);
	});

	it('저장을 보내는 동안에는 막지 않는다', () => {
		expect(look('b', {}, { label: '저장 중', pending: 1 })[1]).toBe('restoreDeck');
	});
});

const stops: (() => void)[] = [];
afterEach(() => { for (const stop of stops.splice(0)) stop(); });

type Answer = Response | Promise<Response>;
/** 저장과 이력을 함께 답하는 허브. 주소마다 정한 답을 차례대로 주고, 마지막 답은 되풀이한다. */
async function opened(answers: Record<string, Answer[]>, first = now) {
	const calls: string[] = [];
	const server = { text: formatDeck(first), tag: tag('a'), refused: false, held: '' };
	const request = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const path = String(input);
		calls.push((init.method ?? 'GET') + ' ' + path);
		if (path === '/api/decks/demo') {
			if (init.method !== 'PUT') return new Response(server.text, {
				headers: { etag: server.tag, 'x-deck-writable': server.held ? '0' : '1', ...(server.held && { 'x-deck-held': server.held }) }
			});
			if (server.refused) return Response.json({ message: '거절' }, { status: 422 });
			if (new Headers(init.headers).get('if-match') !== server.tag) return Response.json({ message: '바뀌었습니다.' }, { status: 412 });
			Object.assign(server, { text: String(init.body), tag: tag('b') });
			return new Response(null, { status: 204, headers: { etag: server.tag } });
		}
		const list = answers[path] ?? [];
		const answer = await (list.length > 1 ? list.shift() : list[0]);
		if (!answer) throw new Error('끊김');
		return answer.clone();
	});
	let snapshot: EditorSnapshot | null = null;
	const session = createEditorSession({
		id: 'demo', generation, previews: {}, library: 0, position: null, onposition() {}, focus() {}, notify() {}, request,
		publish(next) { snapshot = next; }
	});
	const save = () => {
		if (!snapshot) throw new Error('편집기의 상태가 없다');
		return snapshot.save;
	};
	await session.saving.refresh();
	const states: HistoryState[] = [];
	const history = createDeckHistory({ session, save, publish: (state) => { states.push(state); }, request });
	stops.push(() => { history.dispose(); session.dispose(); });
	return {
		session, history, calls, answers, server, save,
		/** 다른 탭이 저장한다. */
		outside(deck: DeckJson) { Object.assign(server, { text: formatDeck(deck), tag: tag('c') }); },
		/** 장면이 다시 지어진다. */
		async rebuild(id: string, sceneMetas = generation.sceneMetas) {
			await session.update({ generation: { ...generation, id: id.repeat(16), sceneMetas }, previews: {}, library: 0 });
			history.sync(session.actions.current());
		},
		get state() { return states[states.length - 1]; },
		get view() { return session.actions.current(); },
		/** 「지금 판」이 붙는 줄의 커밋 */
		get latest() { return currentCommit(states[states.length - 1], save(), session.actions.current().savedTag); },
		listed: () => states[states.length - 1]?.versions?.map(({ commit }) => Number(commit)) ?? null,
		sync: () => { history.sync(session.actions.current()); }
	};
}
const LIST = '/api/decks/demo/history';
const list = (versions: DeckVersion[], more: string | null = null) => Response.json({ versions, more });
const text = (value: DeckJson) => new Response(formatDeck(value));

describe('목록 읽기', () => {
	it('보내지 않은 편집을 먼저 저장하고 목록을 읽는다', async () => {
		const t = await opened({ [LIST]: [list([version(2), version(1)])] });
		t.session.actions.commit({ kind: 'setDeck', title: '새 책' });
		await t.history.start();
		expect(t.calls).toEqual(['GET /api/decks/demo', 'PUT /api/decks/demo', 'GET ' + LIST]);
		expect(t.listed()).toEqual([2, 1]);
		t.sync();
		expect(t.calls).toHaveLength(3);
	});

	it('이전 이력을 이어 붙이고, 새 저장이 생기면 첫 쪽만 다시 읽어 읽어 둔 옛 판을 지킨다', async () => {
		const t = await opened({
			[LIST]: [list([version(5), version(4)], oid(4)), list([version(6), version(5)], oid(5))],
			[LIST + '?before=' + oid(4)]: [list([version(3), version(2)], oid(2))]
		});
		await t.history.start();
		expect(t.state.more).toBe(oid(4));
		await t.history.more();
		expect(t.listed()).toEqual([5, 4, 3, 2]);
		t.session.actions.commit({ kind: 'setDeck', title: '새 책' });
		await t.session.saving.flush();
		t.sync();
		await vi.waitFor(() => { expect(t.listed()).toEqual([6, 5, 4, 3, 2]); });
		expect(t.state.more).toBe(oid(2));
	});

	it('읽지 못하면 까닭을 남기고 스스로 되풀이하지 않는다. 읽어 둔 목록은 그대로다', async () => {
		const t = await opened({ [LIST]: [new Response('{"message":"확인할 수 없습니다."}', { status: 503 }), list([version(1)]), new Response(null, { status: 503 })] });
		await t.history.start();
		t.sync();
		expect(t.state).toMatchObject({ versions: null, reading: false, failed: '이력을 읽지 못했습니다.' });
		expect(t.calls.filter((call) => call.endsWith(LIST))).toHaveLength(1);
		await t.history.again();
		expect(t.state).toMatchObject({ failed: null });
		await t.history.again();
		expect([t.listed(), t.state.failed]).toEqual([[1], '이력을 읽지 못했습니다.']);
	});

	it('첫 목록을 읽는 사이에 저장이 끝났으면 한 번 더 읽는다', async () => {
		const slow = Promise.withResolvers<Response>();
		const t = await opened({ [LIST]: [slow.promise, list([version(3), version(2), version(1)])] });
		const started = t.history.start();
		await vi.waitFor(() => { expect(t.calls).toContain('GET ' + LIST); });
		t.session.actions.commit({ kind: 'setDeck', title: '새 책' });
		await t.session.saving.flush();
		t.sync();
		slow.resolve(list([version(2), version(1)]));
		await started;
		await vi.waitFor(() => { expect([t.listed(), t.state.reading]).toEqual([[3, 2, 1], false]); });
		expect(t.calls.filter((call) => call.endsWith(LIST))).toHaveLength(2);
	});

	it.each([
		['새 판이 되면', [version(5), version(4)], [5, 4, 3, 2, 1]],
		['맨 위의 묶음에 들면', [version(5), version(3)], [5, 3, 2, 1]]
	])('이전 이력을 읽는 사이에 끝난 저장이 %s 이전 이력을 붙인 뒤 첫 쪽을 다시 읽는다', async (_, first, all) => {
		const slow = Promise.withResolvers<Response>();
		const t = await opened({
			[LIST]: [list([version(4), version(3)], oid(3)), list(first, oid(first[1].commit === oid(4) ? 4 : 3))],
			[LIST + '?before=' + oid(3)]: [slow.promise]
		});
		await t.history.start();
		const more = t.history.more();
		t.session.actions.commit({ kind: 'setDeck', title: '새 책' });
		await t.session.saving.flush();
		t.sync();
		expect(t.state.reading).toBe(true);
		slow.resolve(list([version(2), version(1)]));
		await more;
		await vi.waitFor(() => { expect([t.listed(), t.state.reading]).toEqual([all, false]); });
		expect(t.state).toMatchObject({ more: null, failed: null });
	});

	it('이전 이력을 읽지 못했으면 그 까닭을 남기고, 그사이 저장이 끝났어도 새로 읽어 지우지 않는다', async () => {
		const slow = Promise.withResolvers<Response>();
		const t = await opened({
			[LIST]: [list([version(4), version(3)], oid(3))], [LIST + '?before=' + oid(3)]: [slow.promise, list([version(2)])]
		});
		await t.history.start();
		const more = t.history.more();
		t.session.actions.commit({ kind: 'setDeck', title: '새 책' });
		await t.session.saving.flush();
		t.sync();
		slow.resolve(new Response(null, { status: 503 }));
		await more;
		expect(t.state).toMatchObject({ failed: '이력을 읽지 못했습니다.', reading: false, more: oid(3) });
		await t.history.more();
		expect(t.listed()).toEqual([4, 3, 2]);
	});

	it('이력을 연 채 바깥 변경과 어긋나면 목록을 다시 읽어 바깥에서 저장한 판을 보인다', async () => {
		const t = await opened({ [LIST]: [list([version(1)]), list([version(2), version(1)])] });
		await t.history.start();
		t.outside(retitled);
		t.session.actions.commit({ kind: 'setDeck', title: '내 제목' });
		await t.session.saving.flush();
		expect(t.save().conflict).not.toBeNull();
		t.sync();
		await vi.waitFor(() => { expect(t.listed()).toEqual([2, 1]); });
		t.sync();
		expect(t.calls.filter((call) => call.endsWith(LIST))).toHaveLength(2);
	});

	it('저장하지 못해도 목록은 읽는다', async () => {
		const t = await opened({ [LIST]: [list([version(1)])] });
		t.session.dispose();
		await t.history.start();
		expect(t.listed()).toEqual([1]);
	});
});

describe('판 열기', () => {
	const at = (n: number) => LIST + '/' + oid(n);

	it('그 판을 열고 처음 바뀐 구간을 덱의 차례로 찾는다. 맨 위의 판은 지금 판으로 돌아간다', async () => {
		const t = await opened({ [LIST]: [list([version(2), version(1, { at: 7, difference: { ...none, changed: ['d', 'b'] } })])], [at(1)]: [text(past)] });
		await t.history.start();
		t.session.actions.select({ segment: 'c', beat: 0 });
		const [top, old] = t.state.versions ?? [];
		await t.history.open(old);
		expect(t.view).toMatchObject({ deck: past, segment: { id: 'b' }, peek: { commit: oid(1), at: 7, dropped: 0, blocked: null } });
		await t.history.open(top);
		expect(t.view).toMatchObject({ deck: now, peek: null });
	});

	it('빠르게 바꿔 고르면 늦은 앞의 답을 쓰지 않는다', async () => {
		const slow = Promise.withResolvers<Response>();
		const t = await opened({ [LIST]: [list([version(3), version(2), version(1)])], [at(2)]: [slow.promise], [at(1)]: [text(past)] });
		await t.history.start();
		const [, second, third] = t.state.versions ?? [];
		const first = t.history.open(second);
		expect(t.state.opening).toBe(oid(2));
		await t.history.open(third);
		slow.resolve(text(deck([])));
		await first;
		expect(t.view.peek?.commit).toBe(oid(1));
		expect(t.state.opening).toBeNull();
	});

	it('여는 사이에 지금 판으로 돌아갔으면 늦게 온 판을 보이지 않는다', async () => {
		const slow = Promise.withResolvers<Response>();
		const t = await opened({ [LIST]: [list([version(3), version(2), version(1)])], [at(2)]: [slow.promise], [at(1)]: [text(past)] });
		await t.history.start();
		const [, second, third] = t.state.versions ?? [];
		await t.history.open(third);
		t.sync();
		const next = t.history.open(second);
		t.session.peek(null);
		t.sync();
		slow.resolve(text(past));
		await next;
		expect(t.view.peek).toBeNull();
		expect(t.state.opening).toBeNull();
	});

	it('그 뒤에 칸이 바뀐 구간은 빼고 수를 적으며, 그 판 전체로는 되돌릴 수 없다', async () => {
		const old = deck([segment('a', { props: { old: 1 } }), segment('b')]);
		const t = await opened({ [LIST]: [list([version(2), version(1)])], [at(1)]: [text(old)] });
		await t.history.start();
		await t.history.open(t.state.versions?.[1]);
		expect(t.view.deck.segments).toEqual([segment('b')]);
		expect(t.view.peek).toMatchObject({
			dropped: 1, blocked: '슬라이드 1장은 그 뒤에 컴포넌트가 바뀌어 여기에 보이지 않고, 덱 전체를 이때로 되돌릴 수 없습니다.'
		});
	});

	it('지금 없는 테마와 이 작업 공간에 없는 매체는 전체로 되돌리기를 막는다. 지금 덱의 매체는 묻지 않는다', async () => {
		const current = deck([segment('a', { props: { title: photo('1') } })]);
		const old = deck([segment('a', { props: { title: photo('1') } }), segment('b', { props: { title: photo('2') } })], { theme: 'night' });
		const media = '/api/decks/demo/media?ref=' + '2'.repeat(64);
		const t = await opened({ [LIST]: [list([version(2), version(1)])], [at(1)]: [text(old)], [media]: [Response.json({ missing: ['2'.repeat(64)] }), new Response(null, { status: 503 })] }, current);
		await t.history.start();
		await t.history.open(t.state.versions?.[1]);
		const theme = '그때의 테마(night)가 지금 없어 덱 전체를 이때로 되돌릴 수 없습니다.';
		expect(t.view.peek).toMatchObject({
			unregistered: [photo('2')], blocked: theme + ' 그때의 그림이나 영상 1개가 여기에 없어 덱 전체를 이때로 되돌릴 수 없습니다.'
		});
		await t.history.open(t.state.versions?.[1]);
		expect(t.view.peek).toMatchObject({
			unregistered: null, blocked: theme + ' 그림이 여기에 있는지 확인하지 못해 되돌릴 수 없습니다. 다시 고르세요.'
		});
	});

	it('덱을 지운 판과 지금 형식으로 읽을 수 없는 판은 고를 수 없고 까닭이 남는다. 잠깐 읽지 못한 판은 다시 고를 수 있다', async () => {
		const newer = new Response(formatDeck(past).replace('"v": 1', '"v": 99'));
		const t = await opened({
			[LIST]: [list([version(5), version(4, { kind: 'delete', tag: '', difference: null }), version(3), version(2), version(1)])],
			[at(3)]: [newer], [at(2)]: [new Response(null, { status: 404 })], [at(1)]: [new Response(null, { status: 503 }), text(past)]
		});
		await t.history.start();
		const [, removed, unreadable, gone, busy] = t.state.versions ?? [];
		const reason = (one: DeckVersion) => closedReason(t.state, one);
		expect(reason(removed)).toBe('덱을 삭제한 때라 볼 내용이 없습니다.');
		await t.history.open(removed);
		expect(t.calls.some((call) => call.endsWith(removed.commit))).toBe(false);
		expect(reason(unreadable)).toBeNull();
		await t.history.open(unreadable);
		await t.history.open(gone);
		expect([reason(unreadable), reason(gone)]).toEqual(['지금 허브에서 열 수 없는 옛 형식입니다.', '이 덱의 이력에서 찾을 수 없습니다.']);
		await t.history.open(busy);
		expect([reason(busy), t.state.issue]).toEqual([null, '그때의 덱을 읽지 못했습니다. 다시 고르세요.']);
		expect(t.view.peek).toBeNull();
		await t.history.open(busy);
		expect([t.view.peek?.commit, t.state.issue]).toEqual([oid(1), null]);
	});

	it('바깥 변경과 어긋난 동안 맨 위의 판을 고르면 바깥에서 저장한 덱을 읽어 보이고, 돌아오면 내가 고치던 덱이다', async () => {
		const t = await opened({ [LIST]: [list([version(2), version(1)])], [at(2)]: [text(retitled)] });
		t.outside(retitled);
		t.session.actions.commit({ kind: 'setDeck', title: '내 제목' });
		await t.history.start();
		expect(t.save().conflict).not.toBeNull();
		await t.history.open(t.state.versions?.[0]);
		expect(t.calls).toContain('GET ' + at(2));
		expect(t.view).toMatchObject({ deck: retitled,peek: { commit: oid(2), now: { title: '내 제목' } } });
		expect(t.latest).toBeUndefined();
		t.session.peek(null);
		expect(t.view.deck.title).toBe('내 제목');
	});

	it('저장하지 못한 편집이 있으면 맨 위의 판은 지금 판이 아니다', async () => {
		const t = await opened({ [LIST]: [list([version(1)])], [at(1)]: [text(now)] });
		t.server.refused = true;
		t.session.actions.commit({ kind: 'setDeck', title: '내 제목' });
		await t.history.start();
		await t.history.open(t.state.versions?.[0]);
		expect(t.view).toMatchObject({ deck: { title: '책' }, peek: { commit: oid(1) } });
	});

	it('저장을 모으거나 보내는 동안과 그 저장이 든 목록을 읽는 동안에는 맨 위의 판이 그대로 지금 판이다', async () => {
		const slow = Promise.withResolvers<Response>();
		const t = await opened({ [LIST]: [list([version(2), version(1)]), slow.promise], [at(1)]: [text(past)] });
		await t.history.start();
		await t.history.open(t.state.versions?.[1]);
		t.session.peek(null);
		t.session.actions.commit({ kind: 'setDeck', title: '내 제목' });
		const calls = t.calls.length;
		const sending = t.session.saving.flush();
		for (const label of ['저장 중', '저장됨']) {
			expect([t.save().label, t.latest]).toEqual([label, oid(2)]);
			await t.history.open(t.state.versions?.[0]);
			expect(t.view).toMatchObject({ deck: { title: '내 제목' }, peek: null });
			await sending;
			t.sync();
		}
		expect(t.calls.slice(calls)).toEqual(['PUT /api/decks/demo', 'GET ' + LIST]);
		slow.resolve(list([version(3, { tag: tag('b') }), version(2), version(1)]));
		await vi.waitFor(() => { expect(t.latest).toBe(oid(3)); });
	});

	it.each<[string, Partial<DeckSaveState>]>([
		['충돌했으면', { label: '저장 못 함', conflict: 1 }], ['충돌한 판을 다시 확인하는 동안에는', { label: '저장 못 함' }],
		['저장하지 못했으면', { label: '저장 못 함', error: '저장하지 못했습니다.' }], ['저장하지 않은 편집이 있는데 잠겼으면', { hold: '잠겼습니다.' }]
	])('%s 「지금 판」인 줄이 없다', (_, state) => {
		const save: DeckSaveState = { label: '저장 중', pending: 1, writable: true, readOnly: false, conflict: null, hold: null, error: null };
		const listed = { versions: [version(2)], reading: false };
		expect([currentCommit(listed, save, null), currentCommit(listed, { ...save, ...state }, null), currentCommit({ ...listed, versions: null }, save, null)])
			.toEqual([oid(2), undefined, undefined]);
	});

	it('모두 저장한 덱이면 저장이 잠겨도 맨 위의 판이 지금 판이고, 고르면 지금 판으로 돌아온다', async () => {
		const t = await opened({ [LIST]: [list([version(2), version(1)])], [at(1)]: [text(past)] });
		await t.history.start();
		t.server.held = 'live';
		await t.session.saving.refresh();
		expect(t.save()).toMatchObject({ label: '저장됨', writable: false, hold: expect.stringContaining('저장') });
		expect(t.latest).toBe(oid(2));
		await t.history.open(t.state.versions?.[1]);
		expect(t.view.peek?.commit).toBe(oid(1));
		await t.history.open(t.state.versions?.[0]);
		expect(t.view).toMatchObject({ deck: now, peek: null });
		expect(t.calls).not.toContain('GET ' + at(2));
	});

	it('저장한 판을 목록에서 읽지 못했으면 앞 판에 「지금 판」을 남기지 않고, 고르면 그 판을 읽어 보인다', async () => {
		const t = await opened({
			[LIST]: [list([version(2), version(1)]), new Response(null, { status: 503 }), list([version(3, { tag: tag('b') }), version(2), version(1)])],
			[at(2)]: [text(now)]
		});
		await t.history.start();
		t.session.actions.commit({ kind: 'setDeck', title: '새 책' });
		await t.session.saving.flush();
		t.sync();
		await vi.waitFor(() => { expect(t.state.failed).toBe('이력을 읽지 못했습니다.'); });
		expect(t.latest).toBeUndefined();
		await t.history.open(t.state.versions?.[0]);
		expect(t.view).toMatchObject({ deck: { title: '책' }, peek: { commit: oid(2), now: { title: '새 책' } } });
		await t.history.again();
		expect(t.latest).toBe(oid(3));
	});

	it.each([['잠깐 읽지 못한', 503], ['볼 수 없는', 404]])('%s 판은 장면이 다시 지어져도 저절로 열리지 않고 지금 판에 머문다', async (_, status) => {
		const t = await opened({ [LIST]: [list([version(2), version(1)])], [at(1)]: [new Response(null, { status }), text(past)] });
		await t.history.start();
		await t.history.open(t.state.versions?.[1]);
		expect(t.view.peek).toBeNull();
		await t.rebuild('b');
		await vi.waitFor(() => { expect(t.state.opening).toBeNull(); });
		expect(t.view.peek).toBeNull();
		expect(t.calls.filter((call) => call.endsWith(at(1)))).toHaveLength(1);
	});

	it.each([['잠깐 읽지 못했으면', 503], ['볼 수 없으면', 404]])('다른 판을 보다가 고른 판을 %s 장면이 다시 지어질 때 보던 판을 다시 연다', async (_, status) => {
		const t = await opened({
			[LIST]: [list([version(3), version(2), version(1)])], [at(2)]: [text(past)], [at(1)]: [new Response(null, { status }), text(now)]
		});
		await t.history.start();
		await t.history.open(t.state.versions?.[1]);
		t.sync();
		await t.history.open(t.state.versions?.[2]);
		expect(t.view.peek?.commit).toBe(oid(2));
		await t.rebuild('b');
		await vi.waitFor(() => { expect(t.calls.filter((call) => call.endsWith(at(2)))).toHaveLength(2); });
		await vi.waitFor(() => { expect(t.state.opening).toBeNull(); });
		expect(t.view.peek?.commit).toBe(oid(2));
		expect(t.calls.filter((call) => call.endsWith(at(1)))).toHaveLength(1);
	});

	it('장면이 다시 지어지면 보던 판을 새 장면으로 다시 연다', async () => {
		const [meta] = generation.sceneMetas.scenes;
		const old = deck([segment('a'), segment('b')]);
		const t = await opened({ [LIST]: [list([version(2), version(1)])], [at(1)]: [text(old)] }, deck([]));
		await t.history.start();
		await t.history.open(t.state.versions?.[1]);
		t.sync();
		const renamed = { ...generation, id: 'b'.repeat(16), sceneMetas: { scenes: [{ ...meta, fields: { name: meta.fields.title } }] } };
		await t.session.update({ generation: renamed, previews: {}, library: 0 });
		expect(t.view.peek).toBeNull();
		t.sync();
		await vi.waitFor(() => { expect(t.view.peek).toMatchObject({ commit: oid(1), dropped: 2 }); });
	});
});
