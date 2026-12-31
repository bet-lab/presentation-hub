/** 실제 판독·저장 형식과 편집 탭의 공개 동작을 통해 응답 순서와 내보낸 HTTP 요청을 대조한다. */
import { expect, it } from 'vitest';
import { mergeDecks } from './deck-merge.client.ts';
import { openDeckText } from './deck.wire.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import { createDeckFile, createDeckSave, deleteDeckFile, renameDeckFile, restoreDeckFile, type DeckSaveState, type SaveOperation } from './save.client.ts';
import { confirmed, readRevision } from './save-api.wire.ts';
import { appendEdit, reconcile, rejected } from './save-state.decide.ts';
import { Editing, SaveConflict, Sent, type SaveState } from './save-state.model.ts';
import { SaveStep, SaveTag } from './save-state.values.ts';

/** 없는 장면과 처음 보는 전환의 추가 값도 저장 뒤 남아야 한다. */
function deck(title = '처음', id = 'demo'): DeckJson {
	return {
		v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default',
		segments: [{
			id: 'one', scene: 'missing', sceneVersion: 2, seed: 1,
			props: { a: [false, null, { b: 2 }] }, beats: [],
			enter: { kind: 'future', params: { speed: 1 }, ['__proto__']: { x: ['가'] }, extra: 42 }
		}]
	};
}

/** 한 판을 가리키는 따옴표 포함 태그다. */
const tag = (digit: string) => '"' + digit.repeat(64) + '"';

/** GET이 돌려줄 실제 원문과 쓰기 권한이다. */
function revision(digit = 'a', value = deck(), access = '1', text = formatDeck(value)) {
	return new Response(text, { headers: { etag: tag(digit), 'x-deck-writable': access } });
}

/** 외부 변경으로 잠시 잠긴 곳의 응답이다. */
function locked(digit = 'a', value = deck(), held = 'live') {
	const response = revision(digit, value, '0');
	response.headers.set('x-deck-held', held);
	return response;
}

/** 저장한 덱을 다시 보내지 않고 파일 태그만 받는다. */
const saved = (digit: string) => new Response(null, { status: 204, headers: { etag: tag(digit) } });

/** 진단이 있는 HTTP 거절이다. */
const refused = (status: number) => Response.json({ message: '거절됨' }, { status });

/** 장면을 찾지 못해도 원본을 유지하는 실제 편집기 판독기를 쓴다. */
function codec(id: string) {
	return {
		id, format: formatDeck,
		parse(text: string) {
			const file = openDeckText({ id, text }, { scenes: [] });
			return file.ok ? file.deck : null;
		}
	};
}

/** 네트워크에서만 응답 순서를 제어한다. 요청한 조건과 원문, 화면에 전달한 상태와 이력을 기록한다. */
function editor(id = 'demo', workspace?: string, merge?: Parameters<typeof createDeckSave>[0]['merge']) {
	const responses: (Response | Promise<Response> | Error | (() => Promise<Response>))[] = [];
	const calls: { url: string; init: RequestInit }[] = [];
	const history: DeckJson[] = [];
	const views: DeckSaveState[] = [];
	const settled = Promise.withResolvers<void>();
	const timers = new Map<() => void, number>();
	let now = 0;
	const save = createDeckSave({
		...codec(id), workspace, merge,
		replace: (value) => history.push(value),
		publish(view) {
			views.push(view);
			if (calls.length > 1 && view.label !== '저장 중') settled.resolve();
		},
		now: () => now,
		after(ms, run) {
			timers.set(run, ms);
			return () => timers.delete(run);
		},
		request: async (url, init = {}) => {
			calls.push({ url: String(url), init });
			const result = responses.shift();
			if (!result || result instanceof Error) throw result ?? new Error('예정하지 않은 요청');
			return typeof result === 'function' ? result() : result;
		}
	});
	return {
		save, responses, calls, history, views, timers, advance(ms: number) { now += ms; }, settled: settled.promise,
		get view() { return views[views.length - 1]; },
		get choice() {
			const value = this.view.conflict;
			if (value === null) throw new Error('바깥에서 바뀜이 표시되지 않았다');
			return value;
		},
		get writes() {
			return calls.flatMap(({ init }) => {
				if (init.method !== 'PUT') return [];
				const headers = new Headers(init.headers);
				return [[headers.get('if-match'), headers.get('x-deck-operations'), init.body]];
			});
		}
	};
}

/** 첫 판이 유효해 실제 편집을 시작할 수 있는 탭이다. */
async function opened() {
	const tab = editor();
	tab.responses.push(revision());
	await tab.save.refresh();
	expect(tab.view).toEqual({ label: '저장됨', pending: 0, conflict: null, writable: true, readOnly: false, hold: null, error: null });
	return tab;
}

/** 제목은 내가, 구간의 씨앗은 바깥이 고친다. 겹치지 않는지는 실제 규칙이 정한다. */
const seeded = (seed: number, title?: string): DeckJson => {
	const value = deck(title);
	return { ...value, segments: value.segments.map((segment) => ({ ...segment, seed })) };
};

/** 바깥 편집을 얹을 줄 아는 탭이다. 얹은 덱을 받아 두었다가 다음 편집의 출발로 쓴다. */
async function joining(workspace?: string) {
	const joined: DeckJson[] = [];
	const local = { deck: deck() };
	const tab = editor('demo', workspace, (base, theirs) => {
		const next = mergeDecks(base, local.deck, theirs);
		return next && { deck: next, accept: () => { joined.push(local.deck = next); } };
	});
	tab.responses.push(revision());
	await tab.save.refresh();
	return Object.assign(tab, {
		joined,
		edit: (title: string, op: SaveOperation = 'setDeck') => tab.save.confirm(op, local.deck = { ...local.deck, title })
	});
}

it('편집을 보내기 전에 바깥이 다른 곳을 고쳤으면 묻지 않고 그 판 위에 얹어 저장한다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(revision('b', seeded(7)));
	await tab.save.refresh();
	expect(tab.view).toMatchObject({ label: '저장 중', pending: 1, conflict: null, error: null });
	expect(tab.joined).toEqual([seeded(7, '내 제목')]);
	expect(tab.writes).toEqual([]);
	// 얹은 뒤의 편집도 같은 묶음이다.
	tab.edit('더 고친 제목', 'setNotes');
	tab.responses.push(saved('c'));
	await tab.save.flush();
	expect(tab.writes).toEqual([[tag('b'), 'setDeck,setNotes', formatDeck(seeded(7, '더 고친 제목'))]]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
	expect(tab.history).toEqual([deck()]);
	expect(tab.views.filter((view) => view.conflict !== null || view.error)).toEqual([]);
});

it('보낸 뒤에 바깥 판과 어긋났으면 그사이의 편집까지 얹어 새 태그로 다시 보낸다', async () => {
	const tab = await joining();
	tab.responses.push(refused(412), revision('b', seeded(7)), saved('c'));
	tab.edit('내 제목');
	const sending = tab.save.flush();
	tab.edit('이어서 고친 제목', 'setNotes');
	await sending;
	await tab.save.flush();
	expect(tab.writes).toEqual([
		[tag('a'), 'setDeck', formatDeck(deck('내 제목'))], [tag('b'), 'setDeck,setNotes', formatDeck(seeded(7, '이어서 고친 제목'))]
	]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, conflict: null, error: null });
});

it('보낼 때마다 바깥이 먼저 바뀌면 다섯 번까지 얹어 보내고 그다음에는 묻는다. 한 번 저장되면 다시 센다', async () => {
	const tab = await joining();
	const digit = (n: number) => n.toString(16);
	const race = (from: number, times: number, title?: string) => {
		for (let n = from; n < from + times; n++) tab.responses.push(refused(412), revision(digit(n), seeded(n, title)));
	};
	tab.edit('제목 1');
	race(1, 5);
	tab.responses.push(saved('a'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장됨', conflict: null });
	expect(tab.writes).toHaveLength(6);

	tab.edit('제목 2');
	race(6, 6, '제목 1');
	await tab.save.flush();
	expect(tab.writes).toHaveLength(12);
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1 });
	expect(tab.save.outside(tab.choice)).toEqual({ before: seeded(10, '제목 1'), after: seeded(11, '제목 1'), mine: seeded(10, '제목 2') });
});

it('겹치면 묻는다. 묻고 있는 동안 바깥이 다시 바뀌어 겹치지 않게 되어도 사람이 고를 때까지 둔다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(revision('b', deck('바깥 제목')), revision('c', seeded(7)));
	await tab.save.refresh();
	const first = tab.choice;
	await tab.save.refresh();
	expect(tab.choice).not.toBe(first);
	expect(tab.joined).toEqual([]);
	expect(tab.writes).toEqual([]);
	tab.responses.push(saved('d'));
	await tab.save.overwrite(tab.choice);
	expect(tab.writes).toEqual([[tag('c'), 'setDeck', formatDeck(deck('내 제목'))]]);
});

it.each(['닿지 못한', '저장하고 답만 잃은'] as const)('%s 저장 뒤에 바깥이 다른 곳을 고쳤으면 그사이 고친 것까지 얹는다', async (fate) => {
	const tab = await joining();
	tab.edit('내 제목');
	// 연결이 끊긴 동안 더 고쳤다.
	tab.responses.push(new Error(), new Error());
	await tab.save.flush();
	tab.edit('더 고친 제목', 'setNotes');
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 2 });
	tab.responses.push(revision('b', seeded(7, fate === '닿지 못한' ? undefined : '내 제목')), saved('c'));
	await tab.save.retry();
	expect(tab.writes.slice(1)).toEqual([[tag('b'), 'setDeck,setNotes', formatDeck(seeded(7, '더 고친 제목'))]]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, conflict: null, error: null });
});

it('저장하고 답만 잃은 편집을 되돌렸으면 바깥이 다른 곳을 고친 뒤에도 되돌린 채로 저장한다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(new Error(), new Error());
	await tab.save.flush();
	tab.edit('처음', 'undo');
	tab.responses.push(revision('b', seeded(7, '내 제목')), saved('c'));
	await tab.save.retry();
	expect(tab.writes.slice(1)).toEqual([[tag('b'), 'setDeck,undo', formatDeck(seeded(7))]]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, conflict: null, error: null });
});

it('답을 잃은 저장이 다시 보내는 사이에 늦게 저장돼도 그 덱에서 견준다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	// 처음 읽을 때는 저장되기 전이라 다시 보냈고, 그 요청이 닿기 전에 처음 것이 저장되고 바깥도 고쳤다.
	tab.responses.push(new Error(), revision());
	await tab.save.flush();
	tab.edit('처음', 'undo');
	tab.edit('다른 제목');
	tab.responses.push(revision(), refused(412), revision('b', seeded(7, '내 제목')), saved('c'));
	await tab.save.retry();
	expect(tab.writes.slice(1)).toEqual([
		[tag('a'), 'setDeck,undo,setDeck', formatDeck(deck('다른 제목'))], [tag('b'), 'setDeck,undo,setDeck', formatDeck(seeded(7, '다른 제목'))]
	]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, conflict: null, error: null });
});

it('답을 잃은 저장과 같은 칸을 바깥이 또 바꿨으면 되돌린 뒤라도 묻는다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(new Error(), new Error());
	await tab.save.flush();
	tab.edit('처음', 'undo');
	tab.responses.push(revision('b', seeded(7, '바깥 제목')));
	await tab.save.retry();
	expect(tab.save.outside(tab.choice)).toEqual({ before: deck(), after: seeded(7, '바깥 제목'), mine: deck() });
	expect(tab.writes).toHaveLength(1);
	expect(tab.joined).toEqual([]);
});

it('답을 받은 뒤에는 앞서 답을 잃은 저장을 견주지 않는다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(new Error(), revision());
	await tab.save.flush();
	tab.responses.push(revision(), saved('b'));
	await tab.save.retry();
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
	// 저장된 판에서 새로 고친 것이다. 바깥이 처음 제목으로 돌려놓은 것과 겹친다.
	tab.edit('새 제목');
	tab.responses.push(revision('c', seeded(7)));
	await tab.save.refresh();
	expect(tab.view.conflict).not.toBeNull();
});

it.each(['장면이 바뀐', '덮어쓰는'] as const)('%s 동안 어긋난 판은 겹치지 않아도 묻는다', async (when) => {
	const tab = await joining();
	tab.edit('내 제목');
	if (when === '장면이 바뀐') {
		tab.responses.push(revision('b', seeded(7)));
		await tab.save.refresh('scenes');
	} else {
		tab.responses.push(revision('b', deck('바깥 제목')), refused(412), revision('c', seeded(7)));
		await tab.save.refresh();
		await tab.save.overwrite(tab.choice);
	}
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1 });
	expect(tab.view.conflict).not.toBeNull();
	expect(tab.joined).toEqual([]);
});

it('바깥이 내 편집까지 담았으면 새로 보내지 않고 저장된 것으로 본다', async () => {
	const tab = await joining();
	tab.edit('같은 제목');
	tab.responses.push(revision('b', seeded(7, '같은 제목')));
	await tab.save.refresh();
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, conflict: null });
	expect(tab.save.savedTag).toBe(tag('b'));
	expect(tab.joined).toEqual([seeded(7, '같은 제목')]);
	expect(tab.writes).toEqual([]);
	expect(tab.timers.size).toBe(0);
	expect(tab.history).toEqual([deck()]);
});

it('아직 커밋하지 않은 바깥 편집도 얹어 두고, 고치던 것을 거두면 함께 걷히며, 잠금이 풀리면 이어서 저장한다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(locked('b', seeded(7)), locked('c', seeded(8)), revision('a'), saved('d'));
	await tab.save.refresh();
	expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false, pending: 1, conflict: null });
	expect(tab.view.hold).toBeTruthy();
	await tab.save.refresh();
	expect(tab.joined).toEqual([seeded(7, '내 제목'), seeded(8, '내 제목')]);
	expect(tab.writes).toEqual([]);
	await tab.save.refresh();
	await tab.save.flush();
	expect(tab.writes).toEqual([[tag('a'), 'setDeck', formatDeck(deck('내 제목'))]]);
	expect(tab.view).toMatchObject({ label: '저장됨', conflict: null });
});

it('늘 읽기 전용인 곳에서는 얹지 않고 내 편집을 그대로 둔다', async () => {
	const tab = await joining();
	tab.edit('내 제목');
	tab.responses.push(revision('b', seeded(7), '0'));
	await tab.save.refresh();
	expect(tab.view.conflict).not.toBeNull();
	expect(tab.joined).toEqual([]);
});

it('검사를 통과한 입력만 마지막 확정부터 1.5초 모으며, 다른 덱과 전송 전 되돌리기는 쓰지 않는다', async () => {
	const tab = editor('demo', 'test-1');
	const { save, timers, calls } = tab;
	expect(save.confirm('move', deck('금지'))).toBe(false);
	tab.responses.push(revision('a', deck(), '1', JSON.stringify(deck())));
	await save.refresh();
	expect(calls[0]).toMatchObject({ url: '/api/w/test-1/decks/demo', init: { cache: 'no-store', redirect: 'error' } });
	expect(save.confirm('move', deck('다름', 'other'))).toBe(false);
	expect(timers.size).toBe(0);
	save.confirm('move', deck('변경'));
	save.confirm('undo', deck());
	await save.flush();
	expect(timers.size).toBe(0);
	expect(tab.writes).toEqual([]);
	save.confirm('redo', deck('다시'));
	const [first] = timers.keys();
	tab.advance(900);
	const next = deck('완료');
	save.confirm('setDeck', next);
	next.title = '뒤에서 바꿈';
	expect(timers.has(first)).toBe(false);
	expect([...timers.values()]).toEqual([1500]);
	expect(tab.view.gathering).toBe(true);
	expect(tab.view).toMatchObject({ label: '저장 중', pending: 2 });
	tab.responses.push(saved('b'));
	const [send] = timers.keys();
	send();
	await tab.settled;
	expect(tab.writes).toEqual([[tag('a'), 'redo,setDeck', formatDeck(deck('완료'))]]);
	expect(tab.history).toEqual([deck()]);
	expect(tab.view.pending).toBe(0);
});

it('연속해서 옮겨도 첫 조작부터 6초가 되면 그때까지의 마지막 덱을 한 번 보낸다', async () => {
	const tab = await opened();
	tab.responses.push(saved('b'));
	for (let i = 0; i < 6; i++) {
		tab.save.confirm('move', deck('위치 ' + i));
		expect([...tab.timers.values()]).toEqual([Math.min(1500, 6000 - i * 1000)]);
		tab.advance(1000);
	}
	const [send] = tab.timers.keys();
	send();
	await tab.settled;
	expect(tab.writes).toEqual([[tag('a'), 'move,move,move,move,move,move', formatDeck(deck('위치 5'))]]);
	expect(tab.view.gathering).toBeUndefined();
});

it('앞 저장이 늦어 6초를 넘긴 묶음은 더 옮겨도 앞 응답 직후 바로 보낸다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, saved('c'));
	tab.save.confirm('move', deck('첫 이동'));
	const writing = tab.save.flush();
	for (let i = 0; i < 6; i++) {
		tab.save.confirm('move', deck('위치 ' + i));
		tab.advance(1000);
	}
	const [send] = tab.timers.keys();
	send();
	tab.advance(100);
	tab.save.confirm('move', deck('마지막 이동'));
	expect(tab.writes).toHaveLength(1);
	gate.resolve(saved('b'));
	await writing;
	expect(tab.writes).toEqual([
		[tag('a'), 'move', formatDeck(deck('첫 이동'))],
		[tag('b'), 'move,move,move,move,move,move,move', formatDeck(deck('마지막 이동'))]
	]);
	expect(tab.view.pending).toBe(0);
});

it.each(['undo', 'setNotes'] as const)('전송 중 %s는 앞 응답으로 지워지지 않고 새 태그에 이어진다', async (op) => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, saved('c'));
	tab.save.confirm('move', deck('옮김'));
	const writing = tab.save.flush();
	const next = op === 'undo' ? deck() : deck('추가');
	tab.save.confirm(op, next);
	await tab.save.flush();
	expect(tab.view.pending).toBe(2);
	expect(tab.writes).toHaveLength(1);
	gate.resolve(saved('b'));
	await writing;
	expect(tab.writes).toEqual([
		[tag('a'), 'move', formatDeck(deck('옮김'))], [tag('b'), op, formatDeck(next)]
	]);
	expect(tab.view.pending).toBe(0);
	expect(tab.history).toHaveLength(1);
});

it('전송 중 편집과 되돌리기의 합이 보낸 값이면 두 번째 커밋을 만들지 않는다', async () => {
	const tab = await opened();
	tab.responses.push(saved('b'));
	tab.save.confirm('move', deck('보냄'));
	const writing = tab.save.flush();
	tab.save.confirm('setDeck', deck('이후'));
	tab.save.confirm('undo', deck('보냄'));
	await writing;
	expect(tab.writes).toHaveLength(1);
	expect(tab.view.pending).toBe(0);
	expect(tab.timers.size).toBe(0);
});

it('412 두 번과 확인 중 새 입력을 구분하고 사용자가 본 판의 태그만 보낸다', async () => {
	const tab = await opened();
	tab.responses.push(refused(412), revision('b', deck('밖 1')), refused(412), revision('c', deck('밖 2')), saved('d'));
	tab.save.confirm('move', deck('내 것'));
	await tab.save.flush();
	const first = tab.choice;
	await tab.save.overwrite(first);
	const second = tab.choice;
	expect(second).not.toBe(first);
	expect(tab.view).toMatchObject({ pending: 1, label: '저장 못 함', error: null });
	await tab.save.overwrite(first);
	tab.save.confirm('setNotes', deck('더 입력'));
	await tab.save.overwrite(second);
	await tab.save.flush();
	expect(tab.writes).toHaveLength(2);
	await tab.save.overwrite(tab.choice);
	expect(tab.writes).toEqual([
		[tag('a'), 'move', formatDeck(deck('내 것'))],
		[tag('b'), 'move', formatDeck(deck('내 것'))],
		[tag('c'), 'move,setNotes', formatDeck(deck('더 입력'))]
	]);
	expect(tab.view.pending).toBe(0);
	expect(tab.history).toEqual([deck()]);
});

it('다시 읽기가 실패하거나 그사이 입력이 생기면 버리지 않는다. 다음 선택이 성공한 때만 바꾼다', async () => {
	const tab = await opened();
	tab.responses.push(refused(412), revision('b', deck('밖')), refused(503), revision('b', deck('밖')));
	tab.save.confirm('setDeck', deck('내 것'));
	await tab.save.flush();
	const before = tab.choice;
	await tab.save.reload(before);
	expect(tab.view).toMatchObject({ pending: 1, error: '거절됨', conflict: null });
	await tab.save.overwrite(before);
	await tab.save.retry();
	const delayed = Promise.withResolvers<Response>();
	tab.responses.push(delayed.promise, revision('d', deck('가장 최근')));
	const loading = tab.save.reload(tab.choice);
	tab.save.confirm('setDeck', deck('추가'));
	delayed.resolve(revision('c', deck('다음')));
	await loading;
	expect(tab.view.pending).toBe(2);
	expect(tab.history).toEqual([deck()]);
	await tab.save.reload(tab.choice);
	expect(tab.history).toEqual([deck(), deck('가장 최근')]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, conflict: null });
	expect(tab.writes).toHaveLength(1);
});

it('412 확인 GET이 끊기고 원래 판으로 돌아와도 재연결은 덮어쓰기를 승인하지 않는다', async () => {
	const tab = await opened();
	tab.responses.push(refused(412), new Error(), revision());
	tab.save.confirm('move', deck('변경'));
	await tab.save.flush();
	expect(tab.view.error).toBeTruthy();
	await tab.save.retry();
	expect(tab.view.conflict).not.toBeNull();
	expect(tab.writes).toHaveLength(1);
});

it.each(['유실', '412', '태그 누락', '503'])('PUT 응답 %s 뒤 원문이 일치하면 뒤의 편집만 전송한다', async (result) => {
	const tab = await opened();
	const sent = deck('앞');
	const reply = result === '유실' ? new Error() : result === '태그 누락' ? new Response(null, { status: 204 }) :
		refused(Number(result));
	tab.responses.push(reply, revision('b', sent), saved('c'));
	tab.save.confirm('setDeck', sent);
	const writing = tab.save.flush();
	tab.save.confirm('move', deck('뒤'));
	await tab.save.flush();
	await writing;
	expect(tab.writes).toEqual([[tag('a'), 'setDeck', formatDeck(sent)], [tag('b'), 'move', formatDeck(deck('뒤'))]]);
	expect(tab.view).toMatchObject({ pending: 0, label: '저장됨', conflict: null, error: null });
});

it('응답을 잃은 뒤 같은 JSON이라도 바이트가 다르면 사용자 선택 전까지 보존한다', async () => {
	const tab = await opened();
	const next = deck('앞');
	tab.responses.push(new Error(), revision('b', next, '1', JSON.stringify(next)));
	tab.save.confirm('setDeck', next);
	await tab.save.flush();
	expect(tab.view.conflict).not.toBeNull();
	expect(tab.view.pending).toBe(1);
	expect(tab.history).toEqual([deck()]);
	// 정규화한 본문이 같아도 첫 판을 확인한 뒤 두 번째 변경이 생길 수 있다.
	tab.responses.push(refused(412), revision('c', deck('또 바뀜')));
	const choice = tab.choice;
	await tab.save.overwrite(choice);
	expect(tab.writes[1]).toEqual([tag('b'), 'setDeck', formatDeck(next)]);
	expect(tab.choice).not.toBe(choice);
});

it.each([
	['undo', '끊겨도'], ['setDeck', '끊겨도'], ['undo', '출발 판을 돌려줘도'], ['setDeck', '출발 판을 돌려줘도']
] as const)('서버에 닿지 못한 앞 묶음과 단절 중 %s는 확인 조회가 %s 오류를 남기고 재연결 때 마지막 결과만 저장한다', async (op, check) => {
	const tab = await opened();
	tab.responses.push(new Error(), check === '끊겨도' ? new Error() : revision(), revision(), saved('b'));
	tab.save.confirm('move', deck('옮김'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1 });
	const { error } = tab.view;
	expect(error).toBeTruthy();
	tab.save.confirm(op, op === 'undo' ? deck() : deck('추가'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 2, error });
	expect(tab.writes).toHaveLength(1);
	await tab.save.retry();
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
	expect(tab.writes.slice(1)).toEqual(op === 'undo' ? [] : [[tag('a'), 'move,setDeck', formatDeck(deck('추가'))]]);
});

it('단절 전에 이미 저장한 묶음은 재연결 때 다시 보내지 않고 뒤의 되돌리기만 보낸다', async () => {
	const tab = await opened();
	tab.responses.push(new Error(), new Error(), revision('b', deck('앞')), saved('a'));
	tab.save.confirm('move', deck('앞'));
	await tab.save.flush();
	tab.save.confirm('undo', deck());
	await tab.save.retry();
	expect(tab.writes).toEqual([[tag('a'), 'move', formatDeck(deck('앞'))], [tag('b'), 'undo', formatDeck(deck())]]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
});

it.each(['앞', '뒤'] as const)('자기 SSE가 PUT 응답 %s에 와도 뒤 입력과 이력을 유지한다', async (order) => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, revision('b', deck('앞')), saved('c'));
	tab.save.confirm('move', deck('앞'));
	const sending = tab.save.flush();
	tab.save.confirm('setDeck', deck('뒤'));
	if (order === '앞') await tab.save.refresh();
	gate.resolve(saved('b'));
	await sending;
	if (order === '뒤') await tab.save.refresh();
	expect(tab.view).toMatchObject({ conflict: null, pending: 1 });
	await tab.save.flush();
	expect(tab.writes).toEqual([[tag('a'), 'move', formatDeck(deck('앞'))], [tag('b'), 'setDeck', formatDeck(deck('뒤'))]]);
	expect(tab.history).toEqual([deck()]);
});

it.each(['앞', '뒤'] as const)('PUT 응답 %s에 온 알림의 태그가 저장한 판과 같으면 다시 읽지 않고 이어서 보낸다', async (order) => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, saved('c'));
	tab.save.confirm('move', deck('앞'));
	const sending = tab.save.flush();
	tab.save.confirm('setDeck', deck('뒤'));
	if (order === '앞') await tab.save.heard(tag('b'));
	gate.resolve(saved('b'));
	await sending;
	if (order === '뒤') await tab.save.heard(tag('b'));
	expect(tab.view).toMatchObject({ label: '저장 중', conflict: null, pending: 1 });
	await tab.save.flush();
	await tab.save.heard(tag('c'));
	expect(tab.calls.map(({ init }) => init.method ?? 'GET')).toEqual(['GET', 'PUT', 'PUT']);
	expect(tab.writes.map(([match]) => match)).toEqual([tag('a'), tag('b')]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
});

it('저장하는 동안 온 마지막 알림의 태그가 저장한 판과 다르면, 더 고친 것을 보내기 전에 바깥 덱을 읽는다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, revision('c', deck('밖')));
	tab.save.confirm('move', deck('앞'));
	const sending = tab.save.flush();
	tab.save.confirm('setDeck', deck('뒤'));
	await tab.save.flush();
	await tab.save.heard(tag('b'));
	await tab.save.heard(tag('c'));
	gate.resolve(saved('b'));
	await sending;
	expect(tab.writes).toHaveLength(1);
	expect(tab.view).toMatchObject({ pending: 1 });
	expect(tab.choice).toBeGreaterThan(0);
});

it('저장의 답을 잃으면 알림의 태그로 짐작하지 않고 서버의 덱을 읽는다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, revision('b', deck('앞')));
	tab.save.confirm('move', deck('앞'));
	const sending = tab.save.flush();
	await tab.save.heard(tag('b'));
	gate.reject(new Error());
	await sending;
	expect(tab.calls.map(({ init }) => init.method ?? 'GET')).toEqual(['GET', 'PUT', 'GET']);
	expect(tab.view).toMatchObject({ label: '저장됨', error: null });
});

it('읽는 동안 온 알림은 읽은 판과 견준다. 다르거나 파일이 없어졌으면 한 번 더 읽는다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise);
	const reading = tab.save.refresh();
	await tab.save.heard(tag('b'));
	gate.resolve(revision('b', deck('바깥')));
	await reading;
	expect(tab.calls).toHaveLength(2);
	expect(tab.history).toEqual([deck(), deck('바깥')]);

	tab.responses.push(revision('c', deck('또 바깥')));
	await tab.save.heard(tag('c'));
	expect(tab.history).toEqual([deck(), deck('바깥'), deck('또 바깥')]);
	tab.responses.push(new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } }));
	await tab.save.heard(null);
	expect(tab.view.error).toContain('삭제');
	// 지워진 동안에는 앞서 확인한 태그가 와도 되돌아왔는지 읽어야 한다.
	tab.responses.push(revision('c', deck('또 바깥')));
	await tab.save.heard(tag('c'));
	expect(tab.view).toMatchObject({ label: '저장됨', error: null });
	expect(tab.calls).toHaveLength(5);
});

it('바깥에서 고쳤다가 되돌린 사이에 읽은 낡은 답은 편집기에 넣지 않아 되돌리기 이력을 지킨다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, revision('a'));
	const reading = tab.save.heard(tag('b'));
	await tab.save.heard(tag('a'));
	gate.resolve(revision('b', deck('바깥')));
	await reading;
	expect(tab.history).toEqual([deck()]);
	expect(tab.calls).toHaveLength(3);
	expect(tab.view).toMatchObject({ label: '저장됨', error: null });
});

it.each([
	['지워진 사이에 읽은', () => new Response(null, { status: 404, headers: { 'x-deck-missing': '1' } })],
	['끊긴', () => { throw new Error('끊김'); }]
])('덱이 돌아왔다는 알림이 먼저 오면 %s 답의 오류를 보이지 않는다', async (_, answer) => {
	const tab = await opened();
	const gate = Promise.withResolvers<void>();
	tab.responses.push(gate.promise.then(answer), revision('a'));
	const reading = tab.save.heard(null);
	await tab.save.heard(tag('a'));
	gate.resolve();
	await reading;
	expect(tab.view).toMatchObject({ label: '저장됨', error: null });
	expect(tab.calls).toHaveLength(3);
	expect(tab.views.map(({ error }) => error).filter((error) => error !== null)).toEqual([]);
});

it('어긋난 저장 뒤 지워졌다는 답의 본문을 읽는 동안 덱이 돌아오면 보내지 않고 다시 묻는다', async () => {
	const tab = await opened();
	const [reading, gate] = [Promise.withResolvers<void>(), Promise.withResolvers<unknown>()];
	const gone = missing();
	Object.defineProperty(gone, 'json', { value: () => { reading.resolve(); return gate.promise; } });
	tab.responses.push(refused(412), gone, revision('a'), saved('b'));
	tab.save.confirm('move', deck('내 것'));
	const writing = tab.save.flush();
	await reading.promise;
	await tab.save.heard(tag('a'));
	gate.resolve(null);
	await writing;
	expect(tab.writes).toHaveLength(1);
	expect(tab.choice).not.toBeNull();
});

it.each([
	['잠긴 동안', () => locked('a')],
	['읽지 못한 뒤', () => refused(503)]
])('%s에는 확인한 태그가 와도 다시 읽어 풀렸는지 본다', async (_, answer) => {
	const tab = await opened();
	tab.responses.push(answer(), revision());
	await tab.save.refresh();
	expect(tab.view.hold ?? tab.view.error).not.toBeNull();
	await tab.save.heard(tag('a'));
	expect(tab.calls).toHaveLength(3);
	expect(tab.view).toMatchObject({ label: '저장됨', writable: true, error: null });
});

it('바깥 변경과 견주는 중에는 같은 바깥 판의 알림이 와도 보고 있는 확인을 무르지 않는다', async () => {
	const tab = await opened();
	tab.save.confirm('move', deck('내 것'));
	tab.responses.push(revision('b', deck('바깥')), revision('b', deck('바깥')));
	await tab.save.heard(tag('b'));
	const { choice } = tab;
	await tab.save.heard(tag('b'));
	expect(tab.choice).toBe(choice);
	expect(tab.writes).toEqual([]);
});

it.each(['성공', '응답 유실'] as const)('자기 SSE 뒤 외부 덱이 동시에 바뀌면 %s 뒤에도 전송을 멈춘다', async (result) => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, revision('c', deck('밖')), saved('d'));
	tab.save.confirm('move', deck('앞'));
	const writing = tab.save.flush();
	await tab.save.refresh();
	tab.save.confirm('setDeck', deck('뒤'));
	await tab.save.refresh();
	await tab.save.flush();
	if (result === '성공') gate.resolve(saved('b'));
	else gate.reject(new Error());
	await writing;
	expect(tab.writes).toHaveLength(1);
	expect(tab.view.pending).toBe(result === '성공' ? 1 : 2);
	expect(tab.history).toEqual([deck()]);
	await tab.save.overwrite(tab.choice);
	expect(tab.writes[1]).toEqual([tag('c'), result === '성공' ? 'setDeck' : 'move,setDeck', formatDeck(deck('뒤'))]);
});

it('GET이 겹쳐도 마지막 판을 열며 읽는 도중 확정한 편집은 덮지 않는다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, revision('c', deck('최신')), revision('d', deck('다음')));
	const reading = tab.save.refresh();
	await tab.save.refresh();
	gate.resolve(revision('b', deck('한참 전')));
	await reading;
	expect(tab.history).toEqual([deck(), deck('최신')]);
	const later = tab.save.refresh();
	tab.save.confirm('setNotes', deck('내 글'));
	await later;
	expect(tab.history).toEqual([deck(), deck('최신')]);
	expect(tab.view.conflict).not.toBeNull();
	expect(tab.view.pending).toBe(1);
});

it('장면이 바뀌면 덱 태그가 같아도 다시 연다. 편집 중이면 자동 저장과 재시도를 막는다', async () => {
	const tab = await opened();
	tab.responses.push(revision(), revision(), revision(), saved('b'));
	await tab.save.refresh('scenes');
	expect(tab.history).toHaveLength(2);
	tab.save.confirm('setDeck', deck('편집'));
	await tab.save.refresh('scenes');
	await tab.save.retry();
	expect(tab.writes).toEqual([]);
	await tab.save.overwrite(tab.choice);
	expect(tab.writes).toEqual([[tag('a'), 'setDeck', formatDeck(deck('편집'))]]);
});

it('보고 있던 판이 그대로면 다시 읽어도 그 확인이 남는다. 판이나 장면이 바뀌거나 더 고치면 새로 고른다', async () => {
	const tab = await opened();
	const outside = () => revision('b', deck('바깥'));
	tab.save.confirm('move', deck('내 것'));
	tab.responses.push(outside());
	await tab.save.refresh();
	const seen: number[] = [tab.choice];
	// 다른 덱이 저장되거나 연결이 돌아올 때마다 같은 판을 다시 읽는다.
	tab.responses.push(outside(), outside());
	await tab.save.refresh();
	await tab.save.retry();
	expect(tab.choice).toBe(seen[0]);
	expect(tab.save.outside(tab.choice)).toEqual({ before: deck(), after: deck('바깥'), mine: deck('내 것') });

	tab.responses.push(outside());
	await tab.save.refresh('scenes');
	seen.push(tab.choice);
	tab.save.confirm('setNotes', deck('더 고침'));
	seen.push(tab.choice);
	tab.responses.push(revision('c', deck('바깥 2')));
	await tab.save.refresh();
	seen.push(tab.choice);
	expect(new Set(seen).size).toBe(4);
	for (const old of seen.slice(0, -1)) await tab.save.overwrite(old);
	expect(tab.writes).toEqual([]);
	tab.responses.push(saved('d'));
	await tab.save.overwrite(tab.choice);
	expect(tab.writes).toEqual([[tag('c'), 'move,setNotes', formatDeck(deck('더 고침'))]]);
});

it('같은 판을 다시 읽는 동안에는 확인을 받지 않는다', async () => {
	const tab = await opened();
	tab.save.confirm('move', deck('내 것'));
	tab.responses.push(revision('b', deck('바깥')));
	await tab.save.refresh();
	const { choice } = tab;
	const late = Promise.withResolvers<Response>();
	tab.responses.push(late.promise);
	const reading = tab.save.refresh();
	expect(tab.view).toMatchObject({ conflict: null, error: null });
	await tab.save.overwrite(choice);
	late.resolve(revision('b', deck('바깥')));
	await reading;
	expect(tab.writes).toEqual([]);
	expect(tab.choice).toBe(choice);
});

it('422와 작업 사본의 쓰기 중지 동안 입력을 보존하고 재확인한 권한으로만 보낸다', async () => {
	const tab = await opened();
	tab.responses.push(refused(422), revision('a', deck(), '0'), revision(), saved('b'));
	tab.save.confirm('setProps', deck('첫 글'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1, error: '거절됨' });
	tab.save.confirm('setDeck', deck('수정'));
	await tab.save.retry();
	expect(tab.view).toMatchObject({ writable: false, pending: 2 });
	expect(tab.save.confirm('move', deck())).toBe(false);
	expect(tab.writes).toHaveLength(1);
	await tab.save.retry();
	expect(tab.writes[1]).toEqual([tag('a'), 'setProps,setDeck', formatDeck(deck('수정'))]);
	expect(tab.view.pending).toBe(0);
});

it('버전을 번갈아 보는 동안에는 저장하지 않고, 처음 것으로 돌아오면 저장할 것이 없다', async () => {
	const tab = await opened();
	for (const title of ['둘째', '셋째', '둘째']) {
		tab.save.confirm('useTake', deck(title));
		expect(tab.view).toMatchObject({ label: '둘러보는 중', pending: 1 });
		// 바꿀 때마다 기다리는 시간을 새로 잰다
		expect([...tab.timers.values()]).toEqual([4000]);
	}
	tab.save.confirm('useTake', deck());
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
	expect(tab.timers.size).toBe(0);
	tab.save.settle();
	expect(tab.writes).toEqual([]);
});

it.each([
	['머물면', (tab: ReturnType<typeof editor>) => { for (const run of [...tab.timers.keys()]) run(); }],
	['다른 슬라이드로 가면', (tab: ReturnType<typeof editor>) => { tab.save.settle(); }]
])('고른 버전에 %s 마지막 것만 한 번 저장한다', async (_, leave) => {
	const tab = await opened();
	tab.responses.push(saved('b'));
	for (const title of ['둘째', '셋째', '넷째']) tab.save.confirm('useTake', deck(title));
	leave(tab);
	await tab.settled;
	expect(tab.writes).toEqual([[tag('a'), 'useTake', formatDeck(deck('넷째'))]]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0 });
	expect(tab.timers.size).toBe(0);
});

it('버전을 보다가 다른 것을 고치면 여느 편집처럼 모아 저장하고, 고친 뒤에 버전을 바꿔도 미루지 않는다', async () => {
	const tab = await opened();
	tab.save.confirm('useTake', deck('둘째'));
	tab.save.confirm('setProps', deck('고침'));
	expect([...tab.timers.values()]).toEqual([1500]);
	expect(tab.view.label).toBe('저장 중');
	tab.save.confirm('useTake', deck('셋째'));
	expect([...tab.timers.values()]).toEqual([1500]);
	tab.responses.push(saved('b'));
	await tab.save.flush();
	expect(tab.writes).toEqual([[tag('a'), 'useTake,setProps,useTake', formatDeck(deck('셋째'))]]);
});

it.each(['먼저', '나중에'] as const)('거절된 묶음 뒤에 고친 내용은 답이 모으는 시간보다 %s 와도 누르지 않고 한 번 이어서 보낸다', async (order) => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise, saved('b'));
	tab.save.confirm('insert', deck('없는 그림'));
	const sending = tab.save.flush();
	tab.save.confirm('setProps', deck('고른 그림'));
	const [gather] = tab.timers.keys();
	if (order === '나중에') gather();
	gate.resolve(refused(422));
	await sending;
	if (order === '먼저') {
		expect(tab.view).toMatchObject({ label: '저장 중', pending: 2, error: null });
		gather();
		await tab.settled;
	}
	expect(tab.writes).toEqual([
		[tag('a'), 'insert', formatDeck(deck('없는 그림'))], [tag('a'), 'insert,setProps', formatDeck(deck('고른 그림'))]
	]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it('거절을 알린 뒤에는 새로 고칠 때만 다시 보내고, 고친 것도 거절되면 그 까닭을 알린다', async () => {
	const tab = await opened();
	tab.responses.push(refused(422), refused(413), saved('b'));
	tab.save.confirm('insert', deck('없는 그림'));
	await tab.save.flush();
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1, error: '거절됨' });
	expect(tab.writes).toHaveLength(1);
	tab.save.confirm('setNotes', deck('아직 없는 그림'));
	expect(tab.view).toMatchObject({ label: '저장 중', pending: 2, error: null });
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 2, error: '거절됨' });
	expect(tab.writes).toHaveLength(2);
	tab.save.confirm('setProps', deck('고른 그림'));
	await tab.save.flush();
	expect(tab.writes[2]).toEqual([tag('a'), 'insert,setNotes,setProps', formatDeck(deck('고른 그림'))]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it.each([
	['보내는 동안', '고쳤다가', 'insert,setProps,undo'],
	['거절을 알린 뒤', '고쳤다가', 'insert,setProps,undo'],
	['보내는 동안', '저장된 판까지 되돌렸다가', 'insert,undo,redo'],
	['거절을 알린 뒤', '저장된 판까지 되돌렸다가', 'redo']
] as const)('%s %s 거절된 내용으로 돌아가면 까닭을 남기고 사람이 다시 시도할 때만 보낸다', async (when, how, steps) => {
	const tab = await opened();
	const image = deck('없는 그림');
	tab.responses.push(refused(422), revision(), saved('b'));
	tab.save.confirm('insert', image);
	const sending = tab.save.flush();
	if (when === '거절을 알린 뒤') await sending;
	if (how === '고쳤다가') {
		tab.save.confirm('setProps', deck('고른 그림'));
		tab.save.confirm('undo', image);
	} else {
		tab.save.confirm('undo', deck());
		tab.save.confirm('redo', image);
	}
	await sending;
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', error: '거절됨' });
	expect(tab.writes).toHaveLength(1);
	await tab.save.retry();
	expect(tab.writes[1]).toEqual([tag('a'), steps, formatDeck(image)]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it('거절된 내용도 다른 내용을 저장한 뒤에는 새로 보내 판정받는다', async () => {
	const tab = await opened();
	const image = deck('그림');
	const chosen = deck('고른 그림');
	tab.responses.push(refused(422), saved('b'), saved('c'));
	tab.save.confirm('insert', image);
	await tab.save.flush();
	tab.save.confirm('setProps', chosen);
	await tab.save.flush();
	tab.save.confirm('undo', image);
	await tab.save.flush();
	expect(tab.writes).toEqual([
		[tag('a'), 'insert', formatDeck(image)], [tag('a'), 'insert,setProps', formatDeck(chosen)], [tag('b'), 'undo', formatDeck(image)]
	]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it('거절된 뒤 바깥 판과 어긋나면 같은 내용이라도 덮어쓰기를 고른 때 보낸다', async () => {
	const tab = await opened();
	const mine = deck('내 글');
	tab.responses.push(refused(422), revision('c', deck('밖')), saved('d'));
	tab.save.confirm('insert', mine);
	await tab.save.flush();
	await tab.save.refresh();
	expect(tab.view).toMatchObject({ pending: 1, error: null });
	await tab.save.overwrite(tab.choice);
	expect(tab.writes[1]).toEqual([tag('c'), 'insert', formatDeck(mine)]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it.each(['잠긴', '잠기지 않은'] as const)('%s 409로 거절된 사이 고친 내용은 보낼 수 있을 때 합쳐서 한 번만 보낸다', async (state) => {
	const tab = await opened();
	const held = state === '잠긴';
	tab.responses.push(refused(409), ...(held ? [locked(), revision(), revision()] : [revision()]), saved('b'));
	tab.save.confirm('move', deck('앞'));
	const sending = tab.save.flush();
	tab.save.confirm('setDeck', deck('뒤'));
	await tab.save.flush();
	await sending;
	if (held) {
		expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false, pending: 2 });
		expect(tab.view.hold).toBeTruthy();
		expect(tab.writes).toHaveLength(1);
		await tab.save.probe();
	}
	expect(tab.writes).toEqual([
		[tag('a'), 'move', formatDeck(deck('앞'))], [tag('a'), 'move,setDeck', formatDeck(deck('뒤'))]
	]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it('쓰기 권한이 없어 거절되면 권한이 돌아온 뒤에 더 고쳐도 까닭을 남기고 사람이 다시 시도할 때만 보낸다', async () => {
	const tab = await opened();
	tab.responses.push(refused(403), revision());
	tab.save.confirm('move', deck('앞'));
	const sending = tab.save.flush();
	tab.save.confirm('setDeck', deck('뒤'));
	await sending;
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false, pending: 2, error: '거절됨' });
	await tab.save.refresh();
	tab.save.confirm('setNotes', deck('끝'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', writable: true, pending: 3, error: '거절됨' });
	expect(tab.writes).toHaveLength(1);
	tab.responses.push(revision(), saved('b'));
	await tab.save.retry();
	expect(tab.writes[1]).toEqual([tag('a'), 'move,setDeck,setNotes', formatDeck(deck('끝'))]);
});

it.each(['GET', 'PUT', '타이머'])('작업 공간이나 덱을 바꿀 때 이전 %s의 늦은 결과는 화면을 갱신하지 않는다', async (phase) => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise);
	if (phase !== 'GET') tab.save.confirm('move', deck('변경'));
	const running = phase === 'GET' ? tab.save.refresh() : phase === 'PUT' ? tab.save.flush() : undefined;
	const count = tab.views.length;
	const [runTimer] = tab.timers.keys();
	tab.save.dispose();
	const next = editor('other', 'copy');
	next.responses.push(revision('c', deck('다른 판', 'other')));
	await next.save.refresh();
	expect(next.calls[0].url).toBe('/api/w/copy/decks/other');
	expect(tab.timers.size).toBe(0);
	runTimer?.();
	gate.resolve(phase === 'GET' ? revision('b', deck('무효')) : saved('b'));
	await running;
	expect(tab.calls[0].init.signal?.aborted).toBe(true);
	expect(tab.views).toHaveLength(count);
	expect(tab.history).toEqual([deck()]);
	expect(tab.writes).toHaveLength(phase === 'PUT' ? 1 : 0);
	expect(next.history).toEqual([deck('다른 판', 'other')]);
});

it('강한 태그와 쓰기 정보, 올바른 덱이 함께 와야 열고 저장한다', async () => {
	for (const bad of [
		new Response(formatDeck(deck()), { headers: { etag: tag('a') } }),
		revision('a', deck(), 'yes'), revision('g'), revision('a', deck(), '1', '{'), revision('a', deck('남', 'other'))
	]) {
		const tab = editor();
		tab.responses.push(bad);
		await tab.save.refresh();
		expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false });
		expect(tab.history).toEqual([]);
		expect(tab.save.confirm('move', deck('불가'))).toBe(false);
	}
});

it('강한 태그 한 개만 받으며 길이와 글자를 바꾼 값, 목록, 약한 태그를 모두 거른다', () => {
	for (const invalid of [null, '*', 'W/' + tag('a'), tag('a') + ',' + tag('b'), tag('F')]) {
		expect(SaveTag.parse(invalid)).toBeNull();
	}
	for (let n = 0; n < 128; n++) {
		const candidate = '"' + 'a'.repeat(n) + '"';
		expect(SaveTag.parse(candidate)?.text ?? null).toBe(n === 64 ? candidate : null);
		if (n < 64) expect(SaveTag.parse('"' + 'a'.repeat(n) + 'g' + 'f'.repeat(63 - n) + '"')).toBeNull();
	}
});

it('연산 요약만 2048바이트를 넘으면 생략하고 확정된 덱은 그대로 쓴다', async () => {
	const tab = await opened();
	tab.responses.push(saved('b'));
	for (let n = 0; n < 410; n++) tab.save.confirm('move', deck(String(n)));
	expect(tab.view.pending).toBe(410);
	await tab.save.flush();
	expect(tab.writes).toEqual([[tag('a'), null, formatDeck(deck('409'))]]);
});

it('한글 본문은 UTF-8 바이트 한도를 적용하고 전송할 수 없는 편집도 보존하며, 줄이면 이어서 저장한다', async () => {
	const tab = await opened();
	tab.save.confirm('setDeck', deck('가'.repeat(180_000)));
	await tab.save.flush();
	expect(tab.writes).toEqual([]);
	expect(tab.view).toMatchObject({ pending: 1, label: '저장 못 함' });
	// 줄이면 누르지 않아도 저장한다
	tab.responses.push(saved('b'));
	tab.save.confirm('setDeck', deck('가'));
	await tab.save.flush();
	expect(tab.writes).toEqual([[tag('a'), 'setDeck,setDeck', formatDeck(deck('가'))]]);
	expect(tab.view).toMatchObject({ pending: 0, label: '저장됨', error: null });
});

it('생성과 복제는 별도 주소에 각 조건을 담고 실패한 POST는 다시 보내지 않는다', async () => {
	const calls: { url: string; init: RequestInit }[] = [];
	const input = {
		id: 'copy', workspace: 'test', signal: new AbortController().signal,
		request: async (url: RequestInfo | URL, init: RequestInit = {}) => {
			calls.push({ url: String(url), init });
			if (calls.length > 1) return refused(412);
			return new Response(null, { status: 201, headers: { etag: tag('c') } });
		}
	};
	const created = deck('새 덱', 'copy');
	expect(await createDeckFile({ ...input, source: { deck: created } })).toEqual({ ok: true, etag: tag('c') });
	const source = { from: 'demo', etag: tag('a'), title: '가을 학기' };
	expect(await createDeckFile({ ...input, source })).toEqual({ ok: false, message: '거절됨' });
	expect((await createDeckFile({ ...input, source: { from: 'demo', etag: '*' } })).ok).toBe(false);
	expect((await createDeckFile({ ...input, workspace: '..', source })).ok).toBe(false);
	expect((await createDeckFile({ ...input, workspace: 'a'.repeat(65), source })).ok).toBe(false);
	expect((await createDeckFile({ ...input, source: { deck: deck() } })).ok).toBe(false);
	const final = { final: '2026-12-28-1a2b3c4d', title: '다시 쓰는 발표' };
	expect((await createDeckFile({ ...input, source: final })).ok).toBe(false);
	expect(calls.map(({ url, init }) => [url, init.method, new Headers(init.headers).get('if-none-match'), init.body])).toEqual([
		['/api/w/test/decks/copy', 'POST', '*', JSON.stringify({ deck: created })],
		['/api/w/test/decks/copy', 'POST', '*', JSON.stringify(source)],
		['/api/w/test/decks/copy', 'POST', '*', JSON.stringify(final)]
	]);
});

it('불명확한 응답의 확인 GET이 앞 판이면 재전송을 멈추고, 수동 확인 때 이미 쓰인 본문은 비운다', async () => {
	const tab = await opened();
	const local = deck('전송');
	tab.responses.push(new Response(null, { status: 204 }), revision(), revision('b', local));
	tab.save.confirm('setProps', local);
	await tab.save.flush();
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1 });
	expect(tab.writes).toHaveLength(1);
	await tab.save.retry();
	expect(tab.view).toMatchObject({ pending: 0, label: '저장됨', error: null });
	expect(tab.writes).toHaveLength(1);
	expect(tab.history).toEqual([deck()]);
});

it('저장 확인이 늦어도 자기 알림으로 원문이 확인되면 실패 토스트를 띄우지 않는다', async () => {
	const tab = await opened();
	const local = deck('확인');
	tab.responses.push(new Error(), revision('b', local));
	tab.save.confirm('move', local);
	const sending = tab.save.flush();
	await tab.save.refresh();
	await sending;
	expect(tab.view).toMatchObject({ pending: 0, label: '저장됨' });
	expect(tab.views.filter((view) => view.error)).toEqual([]);
});

it('인계로 PUT을 거절한 다음 권한을 되찾아도 외부 판을 덮어쓰지 않는다', async () => {
	const tab = await opened();
	const external = deck('바깥');
	tab.responses.push(refused(403), revision('a', deck(), '0'), revision('c', external), revision('c', external));
	tab.save.confirm('split', deck('수정'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ writable: false, pending: 1, error: '거절됨' });
	expect(tab.save.confirm('move', deck())).toBe(false);
	await tab.save.retry();
	expect(tab.view).toMatchObject({ writable: false, pending: 1 });
	await tab.save.retry();
	expect(tab.view.writable).toBe(true);
	await tab.save.reload(tab.choice);
	expect(tab.writes).toHaveLength(1);
	expect(tab.history).toEqual([deck(), external]);
});

it('GET 권한도 회수되면 재확인 전까지 새 연산은 받지 않고 기존 입력은 보존한다', async () => {
	const tab = await opened();
	tab.responses.push(refused(403), revision(), saved('b'));
	tab.save.confirm('move', deck('앞'));
	await tab.save.refresh();
	expect(tab.view).toMatchObject({ writable: false, pending: 1 });
	expect(tab.save.confirm('setDeck', deck('뒤'))).toBe(false);
	await tab.save.retry();
	expect(tab.writes).toEqual([[tag('a'), 'move', formatDeck(deck('앞'))]]);
});

it('먼저 도착한 외부 변경 뒤 자기 저장 알림이 늦어도, 조회로 본 최신 판을 한 번만 연다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	const outside = deck('밖');
	tab.responses.push(gate.promise, revision('c', outside), revision('c', outside));
	tab.save.confirm('setDeck', deck('내 글'));
	const writing = tab.save.flush();
	await tab.save.refresh();
	gate.resolve(saved('b'));
	await writing;
	await tab.save.refresh();
	expect(tab.history).toEqual([deck(), outside]);
	expect(tab.view).toMatchObject({ pending: 0, conflict: null, error: null });
});

it('자기 알림의 GET이 진행 중일 때 외부 변경이 오면 앞 태그로 다음 묶음을 쓰지 않는다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(saved('b'), gate.promise, revision('c', deck('밖')), saved('d'));
	tab.save.confirm('setNotes', deck('첫 저장'));
	await tab.save.flush();
	const reading = tab.save.refresh();
	tab.save.confirm('move', deck('다음'));
	await tab.save.flush();
	await tab.save.refresh();
	gate.resolve(revision('b', deck('첫 저장')));
	await reading;
	expect(tab.writes).toHaveLength(1);
	await tab.save.overwrite(tab.choice);
	expect(tab.writes[1]).toEqual([tag('c'), 'move', formatDeck(deck('다음'))]);
});

it('불명확한 PUT을 확인하는 중 같은 id의 다른 사본으로 이동하면 뒤의 편집을 전송하지 않는다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	const started = Promise.withResolvers<void>();
	tab.responses.push(new Error(), () => {
		started.resolve();
		return gate.promise;
	});
	tab.save.confirm('move', deck('첫 저장'));
	const writing = tab.save.flush();
	tab.save.confirm('undo', deck());
	await started.promise;
	const count = tab.views.length;
	tab.save.dispose();
	const other = editor('demo', 'other');
	other.responses.push(revision('c', deck('다른 사본')));
	await other.save.refresh();
	gate.resolve(revision('b', deck('첫 저장')));
	await writing;
	await tab.save.retry();
	expect(tab.calls).toHaveLength(3);
	expect(tab.views).toHaveLength(count);
	expect(other.history).toEqual([deck('다른 사본')]);
});

it('잘못된 UTF-8을 대체 문자로 고치거나 서명을 제거해 원문이 같은 것으로 처리하지 않는다', async () => {
	const bytes = new TextEncoder().encode(formatDeck(deck('X')));
	bytes[bytes.indexOf(88)] = 255;
	for (const content of [bytes, '\ufeff' + formatDeck(deck())]) {
		const tab = editor();
		tab.responses.push(new Response(content, { headers: { etag: tag('a'), 'x-deck-writable': '1' } }));
		await tab.save.refresh();
		expect(tab.history).toEqual([]);
		expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false });
	}
});

it('선택·미리보기와 연산 이름에 섞인 내용은 헤더에 올리지 않는다', () => {
	for (const value of ['선택', 'preview', 'move,undo', 'move\n제목', 'setNotes extra']) {
		expect(SaveStep.parse(value)).toBeNull();
	}
});

it('생성 응답이 불확실할 때는 목록 확인을 안내하며 뒤늦은 성공도 중단한 화면에서 열지 않는다', async () => {
	const controller = new AbortController();
	const gate = Promise.withResolvers<Response>();
	const input = { id: 'copy', source: { from: 'demo', etag: tag('a') }, signal: controller.signal };
	const missing = await createDeckFile({ ...input, request: async () => new Response(null, { status: 201 }) });
	expect(missing).toEqual({ ok: false, message: expect.stringContaining('목록') });
	const pending = createDeckFile({ ...input, request: () => gate.promise });
	controller.abort();
	gate.resolve(new Response(null, { status: 201, headers: { etag: tag('b') } }));
	expect((await pending).ok).toBe(false);
});

it('보낸 묶음 뒤 0~32개 입력의 모든 길이에서 저장·거절·외부 변경이 지켜야 하는 연산을 남긴다', async () => {
	const port = codec('demo');
	/** 실제 파일 형식에서 저장 상태로 들어가는 경계다. */
	async function file(digit: string, value: DeckJson) {
		const response = revision(digit, value);
		const read = readRevision(await response.arrayBuffer(), response.headers, port);
		if (!read) throw new Error('유효한 시험 덱');
		return read;
	}
	const start = await file('a', deck());
	const mine = await file('b', deck('첫 입력'));
	const outside = await file('c', deck('남의 글'));
	const batch = confirmed('move', mine.deck, port);
	if (!batch) throw new Error('유효한 연산');
	let current: SaveState = new Sent(start.saved, batch, null);
	const names: string[] = [];
	for (let n = 0; n <= 32; n++) {
		if (!(current instanceof Sent)) throw new Error('전송 중인 묶음이 없다');
		const latest = n === 0 ? mine.deck : deck(String(n));
		const accepted = reconcile(current, mine.saved, mine.original);
		if (n === 0) expect(accepted).toBe(mine.saved);
		else expect(accepted).toBeInstanceOf(Editing);
		const conflict = reconcile(current, outside.saved, outside.original);
		expect(conflict).toBeInstanceOf(SaveConflict);
		const unsaved = rejected(current);
		expect(unsaved).toBeInstanceOf(Editing);
		for (const result of [accepted, conflict, unsaved]) {
			if (!(result instanceof Editing || result instanceof SaveConflict)) continue;
			expect(result.draft.body.text).toBe(formatDeck(latest));
			expect(result.draft.steps.map((step) => step.name)).toEqual(result === accepted ? names : ['move', ...names]);
		}
		const op = n % 2 ? 'setNotes' : 'setDeck';
		const next = confirmed(op, deck(String(n + 1)), port);
		if (!next) throw new Error('유효한 뒤 입력');
		current = appendEdit(current, next);
		names.push(op);
	}
});

it('전송 중 되돌린 연산이 거절되면 저장할 차이나 재시도할 오류가 없고, 다시 하기를 하면 보내지 않고 까닭을 알린다', async () => {
	const tab = await opened();
	tab.responses.push(refused(422));
	tab.save.confirm('setProps', deck('잘못된 값'));
	const pending = tab.save.flush();
	tab.save.confirm('undo', deck());
	await pending;
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
	tab.save.confirm('redo', deck('잘못된 값'));
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1, error: '거절됨' });
	await tab.save.flush();
	expect(tab.writes).toHaveLength(1);
});

it('복제에 쓰는 원본 태그는 화면이 확인한 저장본일 때만 꺼낼 수 있다', async () => {
	const tab = await opened();
	expect(tab.save.savedTag).toBe(tag('a'));
	tab.save.confirm('setDeck', deck('편집'));
	expect(tab.save.savedTag).toBeNull();
	tab.responses.push(saved('b'), refused(503));
	await tab.save.flush();
	expect(tab.save.savedTag).toBe(tag('b'));
	await tab.save.refresh();
	expect(tab.save.savedTag).toBeNull();
	tab.save.dispose();
	expect(tab.save.savedTag).toBeNull();
});

it('외부 변경으로 409가 오면 잠긴 까닭을 알리고, 풀린 것을 확인하면 누르지 않아도 한 번 저장한다', async () => {
	const tab = await opened();
	tab.responses.push(refused(409), locked());
	tab.save.confirm('setDeck', deck('내 글'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false, pending: 1 });
	expect(tab.view.error).toContain('허브 밖에서 바뀌어');
	expect(tab.views.some((view) => view.error === '거절됨')).toBe(false);

	const { length } = tab.views;
	tab.responses.push(locked());
	await tab.save.probe();
	expect(tab.views).toHaveLength(length);
	tab.responses.push(refused(503), new Error());
	await tab.save.probe();
	await tab.save.probe();
	expect(tab.views).toHaveLength(length);

	tab.responses.push(revision(), revision(), saved('b'));
	await tab.save.probe();
	expect(tab.writes.map(([match]) => match)).toEqual([tag('a'), tag('a')]);
	expect(tab.view).toEqual({ label: '저장됨', writable: true, readOnly: false, pending: 0, conflict: null, hold: null, error: null });
	const { length: calls } = tab.calls;
	await tab.save.probe();
	expect(tab.calls).toHaveLength(calls);
});

it('잠긴 곳을 읽는 사이에 이미 풀린 409는 오류를 띄우지 않고 이어서 저장한다. 잠겼다 풀린 뒤에도 같다', async () => {
	const tab = await opened();
	tab.responses.push(refused(409), revision(), saved('b'));
	tab.save.confirm('setDeck', deck('내 글'));
	await tab.save.flush();
	expect(tab.writes).toEqual(['a', 'a'].map((digit) => [tag(digit), 'setDeck', formatDeck(deck('내 글'))]));
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
	expect(tab.views.filter((view) => view.error !== null)).toEqual([]);

	const next = deck('이어 쓴 글');
	tab.responses.push(refused(409), locked('b', deck('내 글')));
	tab.save.confirm('setDeck', next);
	await tab.save.flush();
	tab.responses.push(revision('b', deck('내 글')), revision('b', deck('내 글')), refused(409), revision('b', deck('내 글')), saved('c'));
	await tab.save.probe();
	expect(tab.writes.slice(2)).toEqual(['b', 'b', 'b'].map((digit) => [tag(digit), 'setDeck', formatDeck(next)]));
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it('두 번째 409 뒤에야 잠긴 곳이 보여도 거절 문구를 띄웠다 바꾸지 않는다', async () => {
	const tab = await opened();
	tab.responses.push(refused(409), revision(), refused(409), locked());
	tab.save.confirm('setDeck', deck('내 글'));
	await tab.save.flush();
	expect(tab.view.error).toContain('허브 밖에서 바뀌어');
	expect(tab.views.some((view) => view.error === '거절됨')).toBe(false);
});

it('잠긴 곳이 없는데 또 409면 오류를 남기고, 다시 읽어도 스스로 보내지 않는다', async () => {
	const tab = await opened();
	tab.responses.push(refused(409), revision(), refused(409), revision(), revision());
	tab.save.confirm('setDeck', deck('내 글'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', writable: true, pending: 1, hold: null, error: '거절됨' });
	await tab.save.probe();
	await tab.save.refresh();
	expect(tab.writes).toHaveLength(2);
	tab.responses.push(revision(), saved('b'));
	await tab.save.retry();
	expect(tab.writes).toHaveLength(3);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
});

it('편집이 없어도 잠긴 까닭을 알리고, 바깥 변경이 커밋되면 새 판을 연다', async () => {
	const tab = editor('demo', 'test-1');
	const outside = deck('밖');
	tab.responses.push(locked(), revision('c', outside), revision('c', outside));
	await tab.save.refresh();
	expect(tab.view).toMatchObject({ label: '저장됨', writable: false, pending: 0, error: null });
	expect(tab.view.hold).toMatch(/^라이브의 파일이 허브 밖에서 바뀌어/);
	await tab.save.probe();
	expect(tab.view).toMatchObject({ label: '저장됨', writable: true, hold: null });
	expect(tab.history).toEqual([deck(), outside]);
});

it('잠긴 동안 되물어도 보고 있던 충돌의 선택은 무효가 되지 않고, 실험이 잠긴 때는 라이브를 탓하지 않는다', async () => {
	const tab = editor('demo', 'test-1');
	const outside = deck('밖');
	tab.responses.push(revision(), refused(412), locked('c', outside, 'experiment'), locked('c', outside, 'experiment'));
	await tab.save.refresh();
	tab.save.confirm('move', deck('내 글'));
	await tab.save.flush();
	expect(tab.view.hold).toMatch(/^파일이 허브 밖에서 바뀌어/);
	const { choice } = tab;
	await tab.save.probe();
	expect(tab.choice).toBe(choice);
	tab.responses.push(revision('c', outside), revision('c', outside), saved('d'));
	await tab.save.probe();
	expect(tab.writes).toHaveLength(1);
	await tab.save.overwrite(tab.choice);
	expect(tab.writes[1]).toEqual([tag('c'), 'move', formatDeck(deck('내 글'))]);
});

it.each([
	['응답이 503이고 서버가 뒤에 마저 저장했으면', () => refused(503), 'b'], ['응답이 503이고 저장되지 않았으면', () => refused(503), 'a'],
	['응답을 잃었고 저장되지 않았으면', () => new Error(), 'a']
] as const)('저장 %s 조회가 되살아난 뒤 누르지 않아도 남은 편집까지 저장한다', async (_, answer, after) => {
	const tab = await opened();
	tab.responses.push(answer(), refused(503));
	tab.save.confirm('move', deck('앞'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1 });
	tab.save.confirm('setDeck', deck('뒤'));
	await tab.save.flush();

	// 읽지 못하는 동안에는 되묻기만 하고 아무것도 보내거나 다시 그리지 않는다.
	const { length } = tab.views;
	for (const failure of [refused(503), new Error(), refused(500)]) {
		tab.responses.push(failure);
		await tab.save.probe();
	}
	expect(tab.writes).toHaveLength(1);
	expect(tab.views).toHaveLength(length);
	expect(tab.calls).toHaveLength(6);

	const now = after === 'b' ? deck('앞') : deck();
	tab.responses.push(revision(after, now), revision(after, now), saved('c'));
	await tab.save.probe();
	expect(tab.writes.slice(1)).toEqual([[tag(after), after === 'b' ? 'setDeck' : 'move,setDeck', formatDeck(deck('뒤'))]]);
	expect(tab.view).toEqual({ label: '저장됨', writable: true, readOnly: false, pending: 0, conflict: null, hold: null, error: null });
	const { length: calls } = tab.calls;
	await tab.save.probe();
	expect(tab.calls).toHaveLength(calls);
});

it.each([
	['응답과 확인 조회가 모두 503이고', () => refused(503), 1], ['응답과 확인 조회를 모두 잃었고', () => new Error(), 1],
	['응답이 503이고', () => refused(503), 0], ['응답을 잃었고', () => new Error(), 0]
] as const)('저장 %s 다시 읽을 때 잠겨 있던 편집도 풀리면 누르지 않아도 한 번 이어서 저장한다', async (_, failure, unread) => {
	const tab = await opened();
	tab.responses.push(failure(), ...(unread ? [failure(), locked()] : []), locked());
	tab.save.confirm('setDeck', deck('내 글'));
	await tab.save.flush();
	if (unread) await tab.save.probe();
	expect(tab.view).toMatchObject({ label: '저장 못 함', writable: false, pending: 1 });
	expect(tab.view.error).toBe(tab.view.hold);
	tab.responses.push(locked());
	await tab.save.probe();
	expect(tab.writes).toHaveLength(1);

	tab.responses.push(revision(), revision(), saved('b'));
	await tab.save.probe();
	expect(tab.writes).toEqual(['a', 'a'].map((digit) => [tag(digit), 'setDeck', formatDeck(deck('내 글'))]));
	expect(tab.view).toEqual({ label: '저장됨', writable: true, readOnly: false, pending: 0, conflict: null, hold: null, error: null });
	const { length } = tab.calls;
	await tab.save.probe();
	expect(tab.calls).toHaveLength(length);
});

it('처음 열 때 실패한 조회도 서버가 돌아오면 스스로 열고, 되묻는 사이 다시 실패하면 계속 묻는다', async () => {
	const tab = editor();
	tab.responses.push(refused(503));
	await tab.save.refresh();
	expect(tab.view.error).toBe('거절됨');
	tab.responses.push(revision(), refused(503));
	await tab.save.probe();
	expect(tab.history).toEqual([]);
	tab.responses.push(revision(), revision());
	await tab.save.probe();
	expect(tab.history).toEqual([deck()]);
	expect(tab.view).toMatchObject({ label: '저장됨', error: null });
});

it('조회가 되살아나도 거절된 내용과 권한 거절, 고르지 않은 충돌은 스스로 보내지 않는다', async () => {
	for (const answer of [refused(422), refused(403)]) {
		const tab = await opened();
		tab.responses.push(answer);
		if (answer.status === 403) tab.responses.push(revision());
		tab.save.confirm('setDeck', deck('내 글'));
		await tab.save.flush();
		const { error } = tab.view;
		tab.responses.splice(0);
		tab.responses.push(refused(503));
		await tab.save.refresh();
		tab.responses.push(revision(), revision());
		await tab.save.probe();
		expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1, error });
		expect(tab.writes).toHaveLength(1);
	}

	const tab = await opened();
	const outside = deck('밖');
	tab.responses.push(refused(412), refused(503));
	tab.save.confirm('setDeck', deck('내 글'));
	await tab.save.flush();
	tab.responses.push(revision('c', outside), revision('c', outside));
	await tab.save.probe();
	expect(tab.view.conflict).not.toBeNull();
	expect(tab.writes).toHaveLength(1);
	// 같은 출발 판이 돌아와도 412를 받은 편집은 다시 고르게 한다.
	const same = await opened();
	same.responses.push(refused(412), refused(503));
	same.save.confirm('setDeck', deck('내 글'));
	await same.save.flush();
	same.responses.push(revision(), revision());
	await same.save.probe();
	expect(same.view.conflict).not.toBeNull();
	expect(same.writes).toHaveLength(1);
});

it('조회 권한이 거절되면 되묻기를 멈춘다', async () => {
	const tab = await opened();
	tab.responses.push(refused(503));
	await tab.save.refresh();
	tab.responses.push(refused(403), refused(403));
	await tab.save.probe();
	const { length } = tab.calls;
	expect(tab.view).toMatchObject({ writable: false, error: '거절됨' });
	await tab.save.probe();
	expect(tab.calls).toHaveLength(length);
});

/** 작업 공간은 있고 덱만 없다는 답이다. */
const missing = () => Response.json({ message: '덱을 찾지 못했습니다.' }, { status: 404, headers: { 'x-deck-missing': '1' } });

it('열어 둔 덱이 지워지면 보내지 않고 모으다가, 되돌아오면 누르지 않아도 한 번에 저장한다', async () => {
	const tab = await opened();
	const [one, two] = [deck('지운 뒤 하나'), deck('지운 뒤 둘')];
	tab.responses.push(missing());
	await tab.save.refresh();
	expect(tab.view).toMatchObject({
		label: '저장 못 함', writable: true, error: '덱이 삭제됐습니다. 되돌리면 이어서 편집할 수 있습니다.'
	});
	expect(tab.save.confirm('setProps', one)).toBe(true);
	await tab.save.flush();
	expect(tab.save.confirm('setProps', two)).toBe(true);
	await tab.save.flush();
	expect(tab.writes).toHaveLength(0);
	expect(tab.view).toMatchObject({ pending: 2, conflict: null });
	tab.responses.push(missing());
	await tab.save.probe();
	expect(tab.writes).toHaveLength(0);
	// 알림을 놓쳐도 되물어 돌아온 것을 안다.
	tab.responses.push(revision(), revision(), saved('b'));
	await tab.save.probe();
	expect(tab.writes).toEqual([[tag('a'), 'setProps,setProps', formatDeck(two)]]);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, error: null });
	expect(tab.history).toEqual([deck()]);
});

it.each([['412', () => new Response(null, { status: 412 })], ['끊긴 연결', () => new Error()]])(
	'%s로 끝난 저장이 덱이 지워진 탓이면 충돌로 보지 않고, 돌아온 판이 다르면 고르게 한다', async (_, lost) => {
		for (const digit of ['a', 'b']) {
			const tab = await opened();
			const local = deck('보내던 글');
			tab.responses.push(lost(), missing());
			tab.save.confirm('setProps', local);
			await tab.save.flush();
			expect(tab.view).toMatchObject({ pending: 1, conflict: null, error: expect.stringContaining('삭제됐습니다') });
			if (digit === 'a') tab.responses.push(revision(), saved('c'));
			else tab.responses.push(revision('b', deck('다시 만든 덱')));
			await tab.save.refresh();
			expect(tab.writes).toHaveLength(digit === 'a' ? 2 : 1);
			expect(tab.view).toMatchObject(digit === 'a' ? { label: '저장됨', pending: 0 } : { pending: 1, conflict: expect.any(Number) });
		}
	}
);

it('처음 여는 없는 덱과 작업 공간이 사라진 404는 지워진 덱으로 안내하지 않는다', async () => {
	const fresh = editor();
	fresh.responses.push(missing());
	await fresh.save.refresh();
	expect(fresh.view).toMatchObject({ error: '덱을 찾지 못했습니다.' });
	const tab = await opened();
	tab.responses.push(Response.json({ message: '작업 공간을 찾지 못했습니다.' }, { status: 404 }));
	await tab.save.refresh();
	expect(tab.view).toMatchObject({ error: '작업 공간을 찾지 못했습니다.' });
	await tab.save.probe();
	expect(tab.responses).toHaveLength(0);
});

it('삭제와 되돌리기는 판과 커밋을 조건으로 한 번만 보내고, 모르는 결과는 확인하라고 알린다', async () => {
	const calls: { url: string; init: RequestInit }[] = [];
	const responses: (Response | Error)[] = [];
	const { signal } = new AbortController();
	const target = {
		id: 'demo', workspace: 'test', signal,
		request: async (url: RequestInfo | URL, init: RequestInit = {}) => {
			calls.push({ url: String(url), init });
			const next = responses.shift();
			if (!next || next instanceof Error) throw next ?? new Error('예정하지 않은 요청');
			return next;
		}
	};
	const commit = 'c'.repeat(40);
	responses.push(Response.json({ commit }), new Response(null, { status: 201, headers: { etag: tag('a') } }));
	expect(await deleteDeckFile({ ...target, etag: tag('a') })).toEqual({ ok: true, commit });
	expect(await restoreDeckFile({ ...target, commit })).toEqual({ ok: true, etag: tag('a') });
	expect(calls.map(({ url, init }) => {
		const headers = new Headers(init.headers);
		return [url, init.method, headers.get('if-match'), headers.get('if-none-match'), init.body];
	})).toEqual([
		['/api/w/test/decks/demo', 'DELETE', tag('a'), null, undefined],
		['/api/w/test/decks/demo', 'POST', null, '*', JSON.stringify({ undelete: commit })]
	]);
	for (const [result, message] of [
		[refused(409), '거절됨'], [refused(500), '확인'], [new Error(), '확인'], [Response.json({}), '확인'], [new Response(null, { status: 412 }), '못했습니다']
	] as const) {
		responses.push(result, result instanceof Error ? result : result.clone());
		for (const run of [() => deleteDeckFile({ ...target, etag: tag('a') }), () => restoreDeckFile({ ...target, commit })]) {
			expect(await run()).toEqual({ ok: false, message: expect.stringContaining(message) });
		}
	}
	expect(calls).toHaveLength(12);
	// 목록에서 고른 복원은 마지막 삭제일 때만 하라고 보내고, 아니라는 답을 다른 거절과 가른다.
	responses.push(Response.json({ message: '바뀜', changed: true }, { status: 409 }));
	expect(await restoreDeckFile({ ...target, commit, latest: true })).toEqual({ ok: false, message: '바뀜', changed: true });
	expect(calls.pop()?.init.body).toBe(JSON.stringify({ undelete: commit, latest: true }));
	expect((await deleteDeckFile({ ...target, etag: '*' })).ok).toBe(false);
	expect((await deleteDeckFile({ ...target, id: '../demo', etag: tag('a') })).ok).toBe(false);
	expect((await restoreDeckFile({ ...target, workspace: '..', commit })).ok).toBe(false);
	expect(calls).toHaveLength(12);
});

it('이름은 화면이 읽은 판을 조건으로 한 번만 바꾸고, 모르는 결과는 목록에서 확인하라고 알린다', async () => {
	const calls: { url: string; init: RequestInit }[] = [];
	const responses: (Response | Error)[] = [];
	const target = {
		id: 'demo', to: 'kr-cn-261230', etag: tag('a'), signal: new AbortController().signal,
		request: async (url: RequestInfo | URL, init: RequestInit = {}) => {
			calls.push({ url: String(url), init });
			const next = responses.shift();
			if (!next || next instanceof Error) throw next ?? new Error('예정하지 않은 요청');
			return next;
		}
	};
	responses.push(new Response(null, { status: 204, headers: { etag: tag('b') } }));
	expect(await renameDeckFile(target)).toEqual({ ok: true, etag: tag('b') });
	expect(calls.map(({ url, init }) => [url, init.method, new Headers(init.headers).get('if-match'), init.body])).toEqual([
		['/api/decks/demo/rename', 'POST', tag('a'), JSON.stringify({ to: 'kr-cn-261230' })]
	]);
	for (const [result, message] of [
		[refused(409), '거절됨'], [refused(500), '확인'], [new Error(), '확인'], [new Response(null, { status: 204 }), '확인'], [new Response(null, { status: 412 }), '바꾸지 못했습니다']
	] as const) {
		responses.push(result);
		expect(await renameDeckFile(target)).toEqual({ ok: false, message: expect.stringContaining(message) });
	}
	expect(calls).toHaveLength(6);
	for (const wrong of [{ etag: '*' }, { id: '../demo' }, { signal: AbortSignal.abort() }]) expect((await renameDeckFile({ ...target, ...wrong })).ok).toBe(false);
	expect(calls).toHaveLength(6);
});

it('바깥 변경이 거듭돼도 덮어쓰기나 다시 읽기가 버릴 것은 내 편집이 출발한 판부터 센다', async () => {
	const tab = await opened();
	const left = (after: string, mine: string, before = '처음') => ({ before: deck(before), after: deck(after), mine: deck(mine) });
	tab.save.confirm('setDeck', deck('내 제목'));
	tab.responses.push(revision('b', deck('바깥 1')));
	await tab.save.refresh();
	const first = tab.choice;
	expect(tab.save.outside(first)).toEqual(left('바깥 1', '내 제목'));
	tab.save.confirm('move', deck('더 고침'));
	tab.responses.push(revision('c', deck('바깥 2')));
	await tab.save.refresh();
	expect(tab.save.outside(first)).toBeNull();
	expect(tab.save.outside(tab.choice)).toEqual(left('바깥 2', '더 고침'));
	// 덮어쓰기를 골라도 저장을 확인하기 전까지는 처음 판이 남는다. 412와 422 모두 그렇다.
	tab.responses.push(refused(412), revision('d', deck('바깥 3')));
	await tab.save.overwrite(tab.choice);
	expect(tab.save.outside(tab.choice)).toEqual(left('바깥 3', '더 고침'));
	tab.responses.push(refused(422));
	await tab.save.overwrite(tab.choice);
	tab.responses.push(revision('e', deck('바깥 4')));
	await tab.save.refresh();
	expect(tab.save.outside(tab.choice)).toEqual(left('바깥 4', '더 고침'));
	tab.responses.push(saved('f'));
	await tab.save.overwrite(tab.choice);
	// 저장을 확인한 뒤의 편집은 그 판에서 출발한다.
	tab.save.confirm('setDeck', deck('다음 편집'));
	tab.responses.push(revision('1', deck('바깥 5')));
	await tab.save.refresh();
	expect(tab.save.outside(tab.choice)).toEqual(left('바깥 5', '다음 편집', '더 고침'));
});

it('저장을 보낸 동안 바깥이 바뀌어도 보낸 편집이 출발한 판부터 센다', async () => {
	const tab = await opened();
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise);
	tab.save.confirm('move', deck('보냄'));
	const writing = tab.save.flush();
	tab.save.confirm('setDeck', deck('보낸 뒤'));
	tab.responses.push(revision('b', deck('바깥')));
	gate.resolve(refused(412));
	await writing;
	expect(tab.save.outside(tab.choice)).toEqual({ before: deck(), after: deck('바깥'), mine: deck('보낸 뒤') });
});

/** 답을 시험이 정한 때에 주는 다른 요청이다. */
function transfer(tab: Awaited<ReturnType<typeof opened>>, value = deck('뺀 뒤')) {
	const gate = Promise.withResolvers<string | null>();
	const sent: string[] = [];
	let applied = 0;
	const result = tab.save.transfer(value, (from) => {
		sent.push(from);
		return gate.promise;
	}, () => { applied++; });
	return { gate, sent, result, get applied() { return applied; } };
}

it('다른 요청이 덱을 바꾸는 동안 편집과 조회를 미루고, 새 태그를 받은 뒤 확인해 이력을 남긴다', async () => {
	const tab = await opened();
	const { save } = tab;
	const move = transfer(tab);
	expect(move.sent).toEqual([tag('a')]);
	expect(tab.view).toMatchObject({ label: '저장 중', pending: 1, writable: false, readOnly: false, conflict: null, error: null, hold: null });
	expect(save.savedTag).toBeNull();
	expect(save.confirm('setDeck', deck('끼어듦'))).toBe(false);
	// 서버의 알림과 재연결, 저장 단축키가 답보다 먼저 온다.
	await save.refresh();
	await save.retry();
	await save.flush();
	await save.probe();
	expect(tab.calls).toHaveLength(1);
	expect(move.applied).toBe(0);
	tab.responses.push(revision('b', deck('뺀 뒤')));
	move.gate.resolve(tag('b'));
	expect(await move.result).toBe(true);
	await expect.poll(() => save.savedTag).toBe(tag('b'));
	expect(move.applied).toBe(1);
	expect(tab.calls).toHaveLength(2);
	expect(tab.history).toEqual([deck()]);
	expect(tab.view).toEqual({ label: '저장됨', pending: 0, conflict: null, writable: true, readOnly: false, hold: null, error: null });
	expect(tab.views.filter(({ error }) => error)).toEqual([]);
	// 다음 편집은 새 판에서 출발하고, 옮긴 결과까지 되돌리면 보낼 것이 없다.
	tab.responses.push(saved('c'));
	save.confirm('undo', deck());
	await save.flush();
	expect(tab.writes).toEqual([[tag('b'), 'undo', formatDeck(deck())]]);
	save.confirm('redo', deck('뺀 뒤'));
	save.confirm('undo', deck());
	await save.flush();
	expect(tab.writes).toHaveLength(1);
});

it('알림이 없었으면 새 태그만 받아들이고 다시 읽지 않는다', async () => {
	const tab = await opened();
	const move = transfer(tab);
	move.gate.resolve(tag('b'));
	expect(await move.result).toBe(true);
	expect(tab.save.savedTag).toBe(tag('b'));
	expect(tab.calls).toHaveLength(1);
	expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, writable: true });
});

it.each(['null', '틀린 태그', '예외'])('요청이 %s로 끝나면 서버의 판을 다시 읽어 그대로면 이력을 남기고 바뀌었으면 바꾼다', async (kind) => {
	for (const next of [revision(), revision('b', deck('뺀 뒤'))]) {
		const tab = await opened();
		const move = transfer(tab);
		tab.responses.push(next);
		if (kind === '예외') move.gate.reject(new Error('끊김'));
		else move.gate.resolve(kind === 'null' ? null : 'W/' + tag('b'));
		expect(await move.result).toBe(false);
		await expect.poll(() => tab.save.savedTag).toBeTruthy();
		expect(move.applied).toBe(0);
		expect(tab.calls).toHaveLength(2);
		expect(tab.history).toEqual(next.headers.get('etag') === tag('a') ? [deck()] : [deck(), deck('뺀 뒤')]);
		expect(tab.view).toMatchObject({ label: '저장됨', pending: 0, writable: true, error: null });
	}
});

it('결과를 모르는 요청 뒤에는 서버의 판을 읽을 때까지 저장 중이고 편집을 받지 않는다', async () => {
	const after = deck('뺀 뒤');
	for (const [answer, history, view] of [
		[revision(), [deck()], { label: '저장됨', writable: true, error: null }],
		[revision('b', after), [deck(), after], { label: '저장됨', writable: true, error: null }],
		[refused(503), [deck()], { label: '저장 못 함', error: '거절됨' }],
		[new Error('끊김'), [deck()], { label: '저장 못 함', error: '덱을 다시 읽지 못했습니다.' }]
	] as const) {
		const tab = await opened();
		const gate = Promise.withResolvers<Response>();
		tab.responses.push(gate.promise);
		const move = transfer(tab);
		const from = tab.views.length;
		move.gate.resolve(null);
		await expect.poll(() => tab.calls.length).toBe(2);
		expect(tab.view).toMatchObject({ label: '저장 중', pending: 1, writable: false, readOnly: false, error: null });
		expect(tab.save.savedTag).toBeNull();
		expect(tab.save.confirm('setNotes', deck('그사이 편집'))).toBe(false);
		if (answer instanceof Error) gate.reject(answer);
		else gate.resolve(answer);
		expect(await move.result).toBe(false);
		expect(tab.view).toMatchObject({ pending: 0, conflict: null, ...view });
		expect(tab.history).toEqual(history);
		// 답이 온 뒤에 한 번에 바뀐다
		const seen = tab.views.slice(from).map(({ label, writable }) => label + writable);
		expect(new Set(seen.slice(0, -1))).toEqual(new Set(['저장 중false']));
		expect(tab.writes).toEqual([]);
	}
});

it('저장한 판이 아니거나 쓸 수 없으면 요청을 시작하지 않고, 도는 동안 또 시작하지 않는다', async () => {
	const tab = await opened();
	const never = async () => { throw new Error('보내면 안 된다'); };
	const start = () => tab.save.transfer(deck('뺀 뒤'), never);
	expect(await tab.save.transfer(deck('다름', 'other'), never)).toBe(false);
	tab.save.confirm('setDeck', deck('고치는 중'));
	expect(await start()).toBe(false);
	const gate = Promise.withResolvers<Response>();
	tab.responses.push(gate.promise);
	const writing = tab.save.flush();
	expect(await start()).toBe(false);
	gate.resolve(saved('b'));
	await writing;
	const move = transfer(tab);
	expect(await start()).toBe(false);
	move.gate.resolve(tag('c'));
	expect(await move.result).toBe(true);
	tab.responses.push(refused(503));
	await tab.save.refresh();
	expect(await start()).toBe(false);
	tab.responses.push(revision('c', deck('뺀 뒤'), '0'));
	await tab.save.retry();
	expect(tab.view).toMatchObject({ label: '저장됨', writable: false, readOnly: true });
	expect(await start()).toBe(false);
	expect(await editor().save.transfer(deck(), never)).toBe(false);
});

it('요청이 도는 동안 저장기를 해제하면 늦은 답을 버리고 화면도 조회도 움직이지 않는다', async () => {
	const tab = await opened();
	const move = transfer(tab);
	await tab.save.refresh();
	tab.save.dispose();
	const count = tab.views.length;
	move.gate.resolve(tag('b'));
	expect(await move.result).toBe(false);
	expect(move.applied).toBe(0);
	expect(tab.views).toHaveLength(count);
	expect(tab.calls).toHaveLength(1);
	expect(tab.save.savedTag).toBeNull();
});

it('검사를 끝내지 못한 저장은 까닭과 고친 내용이 남았음을 알리고 다시 시도한다', async () => {
	const tab = await opened();
	const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
	tab.responses.push(Response.json({ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }, { status: 424 }));
	tab.save.confirm('setDeck', deck('수정'));
	await tab.save.flush();
	expect(tab.view).toMatchObject({ label: '저장 못 함', pending: 1, error: '고친 내용은 화면에 남아 있습니다. ' + reason });
	expect(tab.calls).toHaveLength(2);
	tab.responses.push(revision(), saved('b'));
	await tab.save.retry();
	await tab.save.flush();
	expect(tab.view.pending).toBe(0);
	expect(tab.writes).toHaveLength(2);
});
