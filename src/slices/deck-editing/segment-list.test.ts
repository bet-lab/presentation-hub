import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, type EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import {
	afterSelection, chooseAll, clipSelection, destination, drop, duplicateSelection, entrance, insertScene, landing, liftRow, matchesSearch,
	neighbor, nextStep, pickRow, pictureLook, readPictures, removeSelection, segmentRows
} from './segment-list.client.ts';
import { segmentName, segmentReference } from './segment-reference.client.ts';

const generation = 'a'.repeat(16);
const input = 'b'.repeat(64);
const tag = '"' + 'c'.repeat(64) + '"';
const base: DeckJson = {
	v: 1, id: 'demo', title: '새로운 규칙', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		{ id: 'first', scene: 'text', sceneVersion: 1, seed: 3, props: { title: '처음' }, part: 'old', beats: [{ at: 0.6 }] },
		{ id: 'next', scene: 'gone', sceneVersion: 1, seed: 4, props: { boxes: [{ text: '끝' }] }, beats: [], enter: { kind: 'continue' } }
	]
};

function setup(deck = structuredClone(base)) {
	const view: EditorView = {
		deck, segment: deck.segments[0] ?? null, chosen: deck.segments.slice(0, 1).map(({ id }) => id),
		target: deck.segments.length ? { segment: 'first', beat: 0 } : null,
		warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: tag, revision: 1, library: 0,
		generation: { id: generation, player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [{
			id: 'text', name: '제목', kind: 'slide', version: 1, fields: { title: { kind: 'text', label: '제목', description: null } },
			anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
		}] } },
		previews: { text: { title: '다음 제목' } }
	};
	const commit = vi.fn((op: EditJson) => {
		const result = applyEdit(view.deck, op, view.generation.sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		view.deck = result.deck;
		view.revision++;
		return true;
	});
	const part: EditorPart = { view, actions: {
		commit, select: vi.fn(), choose: vi.fn(), current: () => view, cancel: vi.fn(), notify: vi.fn(), preview: () => false,
		freshId: () => 'new', media: async () => ({ ok: false, message: '매체 없음' }),
		draft: () => () => undefined, lost: vi.fn(), saved: async () => true, transfer: vi.fn(),
		stands: vi.fn(), forget: vi.fn(), unsent: () => false
	} };
	return { ...part, commit };
}

describe('목록과 편집기의 경계', () => {
	it('검색과 장면 누락에도 덱의 원래 정지 자리 번호·제목이 남는다', () => {
		const { view } = setup();
		const { rows, count } = segmentRows(view);
		expect(count).toBe(3);
		expect(rows.filter((row) => matchesSearch(' 끝 '.normalize('NFD'), row.title)))
			.toMatchObject([{ id: 'next', index: 1, title: '끝', scene: 'gone', missing: true, first: 2 }]);
		expect(matchesSearch(' GONE ', 'gone')).toBe(true);
	});

	it('구간의 그림은 보이는 것이 달라질 때만 다른 그림이고, 쪽 번호를 그리면 차례가 바뀌어도 다르다', () => {
		const { deck, generation } = setup().view;
		const segment = base.segments[0];
		const look = (change: Partial<SegmentJson> = {}, setting: Partial<DeckJson> = {}, index = 0, made = generation) =>
			pictureLook({ deck: { ...deck, ...setting }, generation: made }, { segment: { ...segment, ...change }, index });
		const now = look();
		expect(look({ id: 'other', notes: '노트', part: 'p', enter: { kind: 'fade' }, beats: [{ at: 0.6, notes: '말' }] }, { title: '새 이름' }, 3)).toBe(now);
		// 쓰지 않는 버전이 늘거나 줄어도 보이는 것은 그대로다
		expect(look({ takes: [{ ...segment, id: 'old', name: '버전 1', scene: 'gone' }, { id: 'new', name: '버전 2', use: true }] })).toBe(now);
		for (const next of [
			look({ props: { title: '고침' } }), look({ seed: 99 }), look({ range: [0, 0.5] }), look({ beats: [{ at: 0.5 }] }), look({ source: '출처' }),
			look({ beats: [{ at: 0.6, dur: 900 }] }),
			look({ adjust: [{ at: '/title', size: 40 }] }), look({}, { theme: 'other' }), look({}, { type: { scale: 1.1 } }),
			look({}, { canvas: { w: 1280, h: 800 } }), look({}, { pageFrame: true }), look({}, {}, 0, { ...generation, id: 'next' })
		]) expect(next).not.toBe(now);
		expect(look({}, { pageFrame: true }, 1)).not.toBe(look({}, { pageFrame: true }, 0));
	});

	it('같은 묶음의 앞 구간이 쓴 시간이 바뀌어도 다른 그림이다. 뒤의 구간과 다른 묶음은 보지 않는다', () => {
		const { generation } = setup().view;
		const [segment] = base.segments;
		const rows = [
			{ ...segment, id: 'before', beats: [{ at: 0.5 }] }, { ...segment, id: 'apart', part: 'other' }, { ...segment, id: 'seen' },
			{ ...segment, id: 'after', beats: [{ at: 0.3 }, { at: 0.6 }] }
		];
		const look = (change: (segments: SegmentJson[]) => SegmentJson[]) => {
			const deck = { ...base, segments: change(rows) };
			const index = deck.segments.findIndex(({ id }) => id === 'seen');
			return pictureLook({ deck, generation }, { segment: deck.segments[index], index });
		};
		const edit = (id: string, next: Partial<SegmentJson>) => (segments: SegmentJson[]) =>
			segments.map((row) => row.id === id ? { ...row, ...next } : row);
		const now = look((segments) => segments);
		for (const change of [
			edit('before', { beats: [{ at: 0.5, dur: 900 }] }), edit('before', { beats: [] }), edit('before', { scene: 'gone' }),
			edit('before', { part: 'other' }), edit('apart', { part: 'old' }), (segments: SegmentJson[]) => segments.slice(1),
			(segments: SegmentJson[]) => segments.toReversed()
		]) expect(look(change)).not.toBe(now);
		for (const change of [
			edit('before', { seed: 9, notes: '말', beats: [{ at: 0.7, notes: '말' }] }), edit('apart', { beats: [{ at: 0.6, dur: 900 }] }),
			edit('after', { beats: [{ at: 0.6, dur: 900 }] })
		]) expect(look(change)).toBe(now);
	});

	it('빈 덱과 선택 뒤에 실제 미리보기 내용과 기본 멈춤점으로 넣고 한 번 확정한다', () => {
		for (const part of [setup({ ...base, segments: [] }), setup()]) {
			const index = part.view.deck.segments.length ? 1 : 0;
			expect(afterSelection(part.view)).toBe(index);
			expect(insertScene(part, 'gone', index)).toBe(false);
			expect(insertScene(part, 'text', index)).toBe(true);
			expect(part.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'insert', index }), { segment: 'new', beat: 0 }, true);
			expect(part.view.deck.segments[index]).toMatchObject({ props: { title: '다음 제목' }, beats: [{ at: 0.5 }] });
		}
	});

	it('복제는 원래 묶음에서 한 구간만 떼고 선택을 새 구간에 둔다', () => {
		const part = setup();
		expect(duplicateSelection(part)).toBe(true);
		expect(part.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'duplicate', ids: ['new'] }), { segment: 'new', beat: 0 }, true);
		expect(part.view.deck.segments[1]).not.toHaveProperty('part');
		expect(part.view.deck.segments[0]?.part).toBe('old');
	});

	it('끄는 동안 판·권한이 바뀌었거나 놓은 곳이 그대로면 쓰지 않는다', () => {
		const part = setup();
		const moving = { id: 'first', ids: ['first'], kind: 'move', revision: 1 } as const;
		part.view.writable = false;
		expect(drop(part, moving, 1)).toBe(false);
		expect(insertScene(part, 'text', 1)).toBe(false);
		expect(duplicateSelection(part)).toBe(false);
		part.view.writable = true;
		for (const index of [-1, 0, 2, NaN]) expect(drop(part, moving, index)).toBe(false);
		expect(drop(part, { ...moving, id: 'gone', ids: ['gone'] }, 1)).toBe(false);
		expect(part.commit).not.toHaveBeenCalled();
		expect(drop(part, moving, 1)).toBe(true);
		expect(drop(part, moving, 0)).toBe(false);
		expect(part.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'move', ids: ['first'], index: 1 }, { segment: 'first', beat: 0 }, true);
	});

	it('실제 목록 영역을 벗어난 놓기는 취소하고 장면 삽입은 같은 행의 위·아래를 구별한다', () => {
		const list = document.createElement('div');
		const row = document.createElement('li');
		list.append(row);
		row.dataset.segmentIndex = '1';
		list.getBoundingClientRect = () => new DOMRect(20, 10, 200, 160);
		row.getBoundingClientRect = () => new DOMRect(20, 30, 200, 90);
		const lift = { kind: 'insert', id: 'text', revision: 1 } as const;
		expect(destination(lift, list, { x: 10, y: 60 })).toBeNull();
		expect(destination(lift, list, { x: 30, y: 60 })).toBe(1);
		expect(destination(lift, list, { x: 30, y: 90 })).toBe(2);
		expect(destination({ ...lift, kind: 'move', ids: ['text'] }, list, { x: 30, y: 90 })).toBe(1);
		const part = setup();
		expect(drop(part, lift, 2)).toBe(true);
		expect(part.view.deck.segments[2]?.scene).toBe('text');
	});

	it('지금 세대의 전환 경고만 표시한다', () => {
		const { view } = setup();
		const row = view.deck.segments[1];
		if (!row) throw new Error('이어 가기 구간이 없다');
		view.preview = { pending: false, error: null, result: {
			type: 'preview-drawn', generation, document: 'a'.repeat(32), seq: 3, load: 1,
			layout: { s: 1, ox: 0, oy: 0, width: 1280, height: 720, dpr: 1, batch: 1 },
			segment: 'next', at: 2, progress: 0, time: 0, transition: null, warnings: [{ segment: 'next', message: '원본 없음' }]
		} };
		expect(entrance(view, row)).toEqual({ visible: true, title: '이어 가기 · 교차로 재생', warning: '원본 없음' });
		view.generation.id = 'd'.repeat(16);
		expect(entrance(view, row).warning).toBe('');
	});
});

/** 이름이 한 글자인 구간들. 대문자는 한 묶음으로 이어져 있다. */
function lettered(names: string, chosen: string) {
	const row = base.segments[0];
	if (!row) throw new Error('첫 구간이 없다');
	const part = setup({ ...base, segments: [...names].map((id, seed) => ({
		...row, id, seed, props: { title: id }, part: id === id.toUpperCase() ? 'linked' : undefined
	})) });
	const { view } = part;
	view.chosen = [...chosen];
	view.segment = view.deck.segments.find(({ id }) => id === chosen.at(-1)) ?? null;
	return { ...part, order: () => view.deck.segments.map(({ id }) => id).join('') };
}

describe('여러 구간을 고르고 옮기기', () => {
	const rows = (names: string) => [...names].map((id) => ({ id }));

	it.each([
		['b', 'abcde', 'd', 'b', 'range', 'bcd', 'd', 'b'],
		['bcd', 'abcde', 'a', 'b', 'range', 'ab', 'a', 'b'],
		['c', 'abcde', 'e', 'b', 'range', 'cde', 'e', 'c'],
		['b', 'abcde', 'd', null, 'toggle', 'bd', 'd', 'd'],
		['bd', 'abcde', 'd', 'd', 'toggle', 'b', 'b', 'b'],
		['bcd', 'abcde', 'b', 'b', 'toggle', 'cd', 'd', 'd'],
		['b', 'abcde', 'b', 'b', 'toggle', 'b', 'b', 'b'],
		['bcd', 'abcde', 'c', 'b', 'one', 'c', 'c', 'c'],
		// 검색에 b가 가려졌다
		['b', 'ace', 'e', 'b', 'range', 'e', 'e', 'e'],
		['b', 'ace', 'e', 'b', 'toggle', 'e', 'e', 'e'],
		['a', 'ace', 'e', 'a', 'range', 'ace', 'e', 'a']
	] as const)('%s를 고른 채 보이는 %s에서 %s를 누르면(처음 %s, %s) %s를 고른다', (chosen, shown, id, anchor, by, ids, now, next) => {
		const { view } = lettered('abcde', chosen);
		expect(pickRow(view, rows(shown), id, anchor, by)).toEqual({ ids: [...ids], now, anchor: next });
	});

	it.each([
		['bd', 'b', 0, 'bdace'], ['bd', 'b', 2, 'acbde'], ['bd', 'd', 4, 'acebd'], ['bd', 'd', 2, 'abdce'], ['bd', 'b', 3, null], ['bd', 'c', 0, 'cabde']
	])('%s를 고르고 %s를 집어 %i번 줄에 놓으면 %s가 된다', (chosen, id, index, wanted) => {
		const part = lettered('abcde', chosen);
		const lift = liftRow(part.view, id);
		expect(lift.ids).toEqual(chosen.includes(id) ? [...chosen] : [id]);
		expect(landing(part.view, lift, index) === null).toBe(wanted === null);
		expect(drop(part, lift, index)).toBe(wanted !== null);
		expect(part.order()).toBe(wanted ?? 'abcde');
	});

	it('한 칸 옮기기는 묶음 전체의 바로 바깥 줄을 넘고, 집은 채 움직이면 함께 집은 다른 줄을 건너뛴다', () => {
		const { view } = lettered('abcde', 'bcd');
		const lift = liftRow(view, 'c');
		expect([neighbor(view, lift.ids, -1), neighbor(view, lift.ids, 1)]).toEqual([0, 4]);
		expect([nextStep(view, lift, 2, 1), nextStep(view, lift, 4, -1), nextStep(view, lift, 2, -1)]).toEqual([4, 2, 0]);
		expect([nextStep(view, lift, 4, 1), nextStep(view, lift, 0, -1)]).toEqual([null, null]);
	});

	it.each([['c', 'd'], ['e', 'd'], ['bd', 'e'], ['de', 'c'], ['abcde', null]])('%s를 지우면 %s로 간다', (chosen, next) => {
		const part = lettered('abcde', chosen);
		expect(removeSelection(part)).toBe(true);
		expect(part.commit).toHaveBeenCalledExactlyOnceWith(
			{ kind: 'remove', ids: [...chosen] }, next === null ? undefined : { segment: next, beat: 0 }, true
		);
	});

	it('여럿을 복제하면 마지막 구간 뒤에 놓고 새 구간을 모두 고르며, 함께 고른 묶음끼리만 잇는다', () => {
		const part = lettered('aBcDe', 'BD');
		let count = 0;
		part.actions.freshId = () => 'new-' + count++;
		expect(duplicateSelection(part)).toBe(true);
		const ids = part.view.deck.segments.map(({ id }) => id);
		const added = ids.slice(4, 6);
		expect(ids).toEqual(['a', 'B', 'c', 'D', ...added, 'e']);
		expect(part.actions.choose).toHaveBeenCalledExactlyOnceWith(added);
		const [first, second] = part.view.deck.segments.slice(4, 6);
		expect(first?.part).toBe(second?.part);
		expect(first?.part).not.toBe('linked');
	});
});

describe('메뉴로 담기', () => {
	const written = vi.fn<(text: string) => Promise<void>>();
	const clipboard = () => {
		written.mockReset().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { platform: 'MacIntel', clipboard: { writeText: written } });
	};
	afterEach(() => { vi.unstubAllGlobals(); });

	it('복사는 덱을 두고 몇 개인지 알리며, 이어진 구간의 일부면 모두 고를 구간을 준다', async () => {
		clipboard();
		const part = lettered('aBcDe', 'aB');
		expect(await clipSelection(part, false)).toMatchObject({
			message: '구간 2개를 복사했습니다. ⌘V로 붙여넣으세요. 이어진 구간 2개 가운데 일부입니다.', all: ['a', 'B', 'D']
		});
		expect(JSON.parse(written.mock.calls[0]?.[0].split('\n')[1] ?? '').segments).toHaveLength(2);
		expect(part.commit).not.toHaveBeenCalled();
		chooseAll(part.actions, ['a', 'B', 'D', 'gone']);
		expect(part.actions.choose).toHaveBeenCalledExactlyOnceWith(['a', 'B', 'D', 'gone'], undefined, true);
		part.view.chosen = ['B', 'D'];
		vi.stubGlobal('navigator', { platform: 'Win32', clipboard: { writeText: written } });
		expect(await clipSelection(part, false)).toMatchObject({ message: '구간 2개를 복사했습니다. Ctrl+V로 붙여넣으세요.', all: null });
	});

	it('잘라내기는 다 쓴 뒤에만 지운다. 쓰지 못했거나 그사이 덱이 바뀌었거나 읽기 전용이면 지우지 않는다', async () => {
		clipboard();
		const part = lettered('abcde', 'bc');
		written.mockRejectedValueOnce(new Error('막힘'));
		expect(await clipSelection(part, true)).toBe('클립보드에 담지 못해 구간을 지우지 않았습니다.');
		written.mockImplementationOnce(async () => { part.view.deck = { ...part.view.deck, title: '다른 제목' }; });
		expect(await clipSelection({ ...part, view: { ...part.view } }, true)).toMatchObject({ message: expect.stringContaining('지우지는 않았습니다.') });
		part.view.writable = false;
		expect(await clipSelection(part, true)).toBeNull();
		expect(written).toHaveBeenCalledTimes(2);
		expect(part.commit).not.toHaveBeenCalled();
		part.view.writable = true;
		expect(await clipSelection(part, true)).toMatchObject({ message: '구간 2개를 잘라냈습니다. ⌘V로 붙여넣으세요.', all: null });
		expect(part.order()).toBe('ade');
	});

	it('붙일 수 없는 크기면 담지도 지우지도 않고 알린다', async () => {
		clipboard();
		const part = lettered('ab', 'a');
		const [row] = part.view.deck.segments;
		if (row) row.props = { title: '가'.repeat(1024 * 1024) };
		expect(await clipSelection(part, true)).toBeNull();
		expect(part.actions.notify).toHaveBeenCalledExactlyOnceWith('구간이 너무 커서 잘라내지 않았습니다. 나누어 담으세요.');
		expect(written).not.toHaveBeenCalled();
		expect(part.commit).not.toHaveBeenCalled();
	});
});

it('참조는 덱 파일과 실험, 구간의 번호·이름·장면·자리와 지금 연 편집 주소를 적는다', () => {
	const { view } = setup();
	view.chosen = ['first', 'next'];
	expect(segmentReference(view, 'https://hub.example/decks/demo/edit')).toBe(`덱 「새로운 규칙」 (decks/demo/deck.json)
- 1번 「처음」 · 장면 text · segments[0] · id first
  https://hub.example/decks/demo/edit?segment=first&beat=0
- 2번 「끝」 · 장면 gone · segments[1] · id next
  https://hub.example/decks/demo/edit?segment=next&beat=0
`);
	view.workspace = 'draft';
	expect(segmentReference(view, 'https://hub.example/w/draft/decks/demo/edit')).toContain('(decks/demo/deck.json, 실험 draft)\n');
});

it('구간의 이름은 번호와 제목이고, 덱에 없는 구간에는 이름이 없다', () => {
	const { view } = setup();
	expect(segmentName(view, 'first')).toBe('1번 「처음」');
	expect(segmentName(view, 'next')).toBe('2번 「끝」');
	expect(segmentName(view, 'gone')).toBeUndefined();
});

describe('저장 판과 정지 자리의 결합', () => {
	const reply = (file: DeckJson, etag = tag, stops = 3, id = generation) => vi.fn<typeof fetch>(async (url) =>
		String(url).includes('/stops?') ? Response.json({ generation: id, input, stops })
			: new Response(formatDeck(file), { headers: { etag } }));
	it('작업 공간·세대·촬영 입력으로 요청을 고정한다', async () => {
		const { view } = setup();
		view.workspace = 'new-deck';
		const request = reply(view.deck);
		const pictures = await readPictures(view, 3, new AbortController().signal, request);
		if (pictures.state !== 'ready') throw new Error(pictures.state);
		expect(request.mock.calls.map(([url]) => url)).toEqual([
			'/w/new-deck/decks/demo/stops?generation=' + generation, '/api/w/new-deck/decks/demo'
		]);
		expect(pictures.url(2)).toBe('/w/new-deck/decks/demo/thumbnails/2?generation=' + generation + '&comparison=' + input);
	});

	it('지난 판을 보는 동안에는 저장 중이어도 그 판의 정지 자리와 그림을 읽고 지금 파일과 견주지 않는다', async () => {
		const { view } = setup();
		const commit = 'd'.repeat(40);
		const past = { ...view, savedTag: null, writable: false, peek: {
			deck: view.deck, now: { ...base, segments: [] }, commit, at: 0, difference: null, dropped: 0, blocked: null, unregistered: []
		} };
		const request = reply(view.deck);
		const pictures = await readPictures(past, 3, new AbortController().signal, request);
		if (pictures.state !== 'ready') throw new Error(pictures.state);
		const query = '?generation=' + generation + '&at=' + commit;
		expect(request.mock.calls.map(([url]) => url)).toEqual(['/decks/demo/stops' + query]);
		expect(pictures.url(2)).toBe('/decks/demo/thumbnails/2' + query + '&comparison=' + input);
		// 서버가 세는 자리와 다르면 다른 구간의 그림일 수 있다
		expect(await readPictures(past, 2, new AbortController().signal, request)).toEqual({ state: 'failed' });
	});

	it('저장 중, 취소, 정지 자리 수·세대·태그·본문 불일치와 연결 실패 때 지난 그림을 내지 않는다', async () => {
		const { view } = setup();
		const controller = new AbortController();
		const request = reply(view.deck);
		expect(await readPictures({ ...view, savedTag: null }, 3, controller.signal, request)).toEqual({ state: 'saving' });
		expect(request).not.toHaveBeenCalled();
		for (const read of [
			reply(base, tag, 2), reply(base, tag, 3, 'e'.repeat(16)),
			reply({ ...base, title: '같은 주소의 다른 덱' }), vi.fn<typeof fetch>().mockRejectedValue(new Error('연결 끊김'))
		]) expect(await readPictures(view, 3, controller.signal, read)).toEqual({ state: 'failed' });
		// 밖에서 덱이나 장면이 바뀐 것은 따로 알린다
		for (const read of [
			reply(base, 'different'), reply(base, 'different', 2),
			vi.fn<typeof fetch>(async () => new Response('', { status: 409 })), vi.fn<typeof fetch>(async () => new Response('', { status: 404 }))
		]) {
			expect(await readPictures(view, 3, controller.signal, read)).toEqual({ state: 'failed', stale: true });
		}
		controller.abort();
		expect(await readPictures(view, 3, controller.signal, request)).toEqual({ state: 'failed' });
		expect(request).toHaveBeenCalledTimes(1);
	});
});

it('검색에 가려진 줄은 키보드 이동에서 건너뛴다', () => {
	const { view } = lettered('abcde', 'c');
	const shown = [...'ace'].map((id) => ({ id }));
	const lift = liftRow(view, 'c');
	expect([neighbor(view, lift.ids, -1, shown), neighbor(view, lift.ids, 1, shown)]).toEqual([0, 4]);
	expect([nextStep(view, lift, 2, 1, shown), nextStep(view, lift, 2, -1, shown), nextStep(view, lift, 4, 1, shown)]).toEqual([4, 0, null]);
});

describe('늦게 끝난 메뉴의 잘라내기', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		document.body.replaceChildren();
	});
	const add = (html: string) => { document.body.innerHTML = html; document.querySelector<HTMLElement>('[tabindex],input')?.focus(); };

	it.each([
		['다른 구간을 골랐으면', (view: EditorView) => { view.chosen = ['d']; view.revision++; }, false],
		['글을 쓰기 시작했으면', () => add('<input>'), false],
		['대화창을 열었으면', () => add('<div role="dialog"></div>'), false],
		['구간을 집었으면', () => add('<div data-lifted></div>'), false],
		['닫히는 중인 메뉴에 초점이 남았을 뿐이면', () => add('<div role="menu" data-state="closed"><div tabindex="0"></div></div>'), true]
	])('%s 지우기만 하는지 가린다', async (_, meanwhile, move) => {
		const part = lettered('abcde', 'b');
		vi.stubGlobal('navigator', { platform: 'MacIntel', clipboard: { writeText: async () => meanwhile(part.view) } });
		expect(await clipSelection({ ...part, view: { ...part.view } }, true)).toMatchObject({ message: expect.stringContaining('잘라냈습니다') });
		expect(part.commit).toHaveBeenCalledExactlyOnceWith(
			{ kind: 'remove', ids: ['b'] }, move ? { segment: 'c', beat: 0 } : undefined, move);
	});
});
