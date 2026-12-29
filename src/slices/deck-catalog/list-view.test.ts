import { describe, expect, it } from 'vitest';
import { agoText, DeckQuery, DeckSort, ListForm } from './list-view.values.ts';
import { canvasText, countText, deckName, filterList, missingIndex, readBuildGeneration, readDeckList, sortList, withoutHidden, type DeckListJson } from './list.wire.ts';

const issue = (rule: string): { rule: string; path: string; message: string } => ({ rule, path: '', message: `${rule} 의 글` });

const LIST: DeckListJson = {
	decks: [
		{ id: 'rule-pattern', title: '작은 규칙이 만드는 무늬', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 4, warnings: [] },
		{ id: 'quarterly', title: 'Quarterly Review', canvas: { w: 1280, h: 800 }, theme: 'brand', segmentCount: 0, warnings: [issue('unknown-scene')] }
	],
	unreadable: [{ id: 'broken-deck', errors: [issue('deck-shape')] }]
};

describe('목록의 꼴', () => {
	it('활성 장의 장면 누락만 그 장 번호에 연결한다', () => {
		const absent = issue('unknown-scene');
		expect(missingIndex({ ...absent, path: '/segments/0/scene' })).toBe(0);
		expect(missingIndex({ ...absent, path: '/segments/2/scene' })).toBe(2);
		expect(missingIndex({ ...absent, path: '/segments/2/takes/1/scene' })).toBeNull();
		expect(missingIndex({ ...absent, path: '/segments/2/props/scene' })).toBeNull();
		expect(missingIndex({ ...issue('scene-version-newer'), path: '/segments/2/scene' })).toBeNull();
	});

	it('주소에 값이 없거나 모르는 값이면 카드 격자이고, table 이면 표다', () => {
		expect(ListForm.of(null)).toBe(ListForm.GRID);
		expect(ListForm.of('')).toBe(ListForm.GRID);
		expect(ListForm.of('cards')).toBe(ListForm.GRID);
		expect(ListForm.of('TABLE')).toBe(ListForm.GRID);
		expect(ListForm.of('grid')).toBe(ListForm.GRID);
		expect(ListForm.of('table')).toBe(ListForm.TABLE);
	});

	it('카드 격자는 주소에서 지우고(null), 표는 table 로 둔다', () => {
		expect(ListForm.GRID.search).toBeNull();
		expect(ListForm.TABLE.search).toBe('table');
		expect(ListForm.of(ListForm.TABLE.search)).toBe(ListForm.TABLE);
		expect(ListForm.of(ListForm.GRID.search)).toBe(ListForm.GRID);
	});
});

describe('차례', () => {
	const deck = (id: string, title: string, edited: number | undefined, o: Partial<DeckListJson['decks'][number]> = {}) =>
		({ id, title, canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 1, warnings: [], edited, ...o }) satisfies DeckListJson['decks'][number];
	const MANY: DeckListJson = {
		decks: [
			deck('a', '10월 보고', 300, { theme: 'plotter', segmentCount: 9 }),
			deck('b', '2월 보고', 100, { canvas: { w: 1280, h: 800 }, warnings: [issue('unknown-scene')] }),
			deck('c', 'Annual', undefined),
			deck('d', '가을 발표', 300, { segmentCount: 4 })
		],
		unreadable: LIST.unreadable
	};
	const names: Record<string, string> = { default: '흰 바탕', plotter: '가는 선' };
	const themeName = (id: string) => names[id] ?? id;
	const order = (sort: DeckSort) => sortList(MANY, sort, themeName).decks.map(({ id }) => id).join('');

	it('적지 않으면 최근에 고친 덱이 앞이고, 때를 모르는 덱은 뒤다. 때가 같으면 id 차례다', () => {
		expect(DeckSort.of(null)).toBe(DeckSort.RECENT);
		expect(order(DeckSort.RECENT)).toBe('adbc');
		expect(order(DeckSort.of('edited'))).toBe('badc');
	});

	it('열마다 그 값의 차례로 놓는다. 제목의 수는 크기로 견준다', () => {
		expect(order(DeckSort.of('title'))).toBe('badc');
		expect(order(DeckSort.of('-title'))).toBe('cdab');
		expect(order(DeckSort.of('id'))).toBe('abcd');
		expect(order(DeckSort.of('canvas'))).toBe('acdb');
		// 테마는 id 가 아니라 화면에 적는 이름의 차례다
		expect(order(DeckSort.of('theme'))).toBe('abcd');
		expect(order(DeckSort.of('-theme'))).toBe('bcda');
		expect(order(DeckSort.of('-segments'))).toBe('adbc');
		expect(order(DeckSort.of('-warnings'))).toBe('bacd');
	});

	it('읽지 못한 덱은 차례를 바꿔도 그대로 따로 남고, 받은 목록은 고치지 않는다', () => {
		const before = structuredClone(MANY);
		expect(sortList(MANY, DeckSort.of('-title'), themeName).unreadable).toEqual(LIST.unreadable);
		expect(MANY).toEqual(before);
	});

	it('모르는 값은 기본 차례이고, 기본 차례는 주소에서 지운다', () => {
		for (const raw of ['', 'name', '--title', '-', 'TITLE']) expect(DeckSort.of(raw), raw).toBe(DeckSort.RECENT);
		expect(DeckSort.of('-edited')).toBe(DeckSort.RECENT);
		expect(DeckSort.RECENT.search).toBeNull();
		expect(DeckSort.of('-title').search).toBe('-title');
	});

	it('머리를 누르면 그 열의 먼저 볼 쪽, 반대쪽, 기본 차례로 돈다', () => {
		const steps = (column: Parameters<DeckSort['pressed']>[0]) => {
			let sort = DeckSort.RECENT;
			return [1, 2, 3].map(() => (sort = sort.pressed(column)).search);
		};
		expect(steps('title')).toEqual(['title', '-title', null]);
		expect(steps('segments')).toEqual(['-segments', 'segments', null]);
		expect(steps('edited')).toEqual(['edited', null, 'edited']);
		expect(DeckSort.of('-title').pressed('id').search).toBe('id');
	});

	it('어느 열의 어느 쪽 차례인지 안다', () => {
		expect([DeckSort.RECENT.by('edited'), DeckSort.RECENT.by('title'), DeckSort.RECENT.descending]).toEqual([true, false, true]);
		expect([DeckSort.of('title').by('title'), DeckSort.of('title').descending]).toEqual([true, false]);
	});
});

describe('고친 때의 글', () => {
	const MINUTE = 60_000;
	const HOUR = 60 * MINUTE;
	const DAY = 24 * HOUR;

	it('지난 시간을 가장 큰 단위 하나로 내려 적는다', () => {
		const now = Date.parse('2026-12-25T12:00:00Z');
		for (const [past, text] of [
			[0, '방금'], [MINUTE - 1, '방금'], [MINUTE, '1분 전'], [HOUR - 1, '59분 전'], [HOUR, '1시간 전'], [DAY - 1, '23시간 전'],
			[DAY, '1일 전'], [3 * DAY, '3일 전'], [7 * DAY - 1, '6일 전'], [7 * DAY, '1주 전'], [29 * DAY, '4주 전'], [30 * DAY, '1개월 전'],
			[364 * DAY, '11개월 전'], [365 * DAY, '1년 전'], [800 * DAY, '2년 전']
		] as const) expect(agoText(now - past, now), String(past)).toBe(text);
	});

	it('이 기기의 시계보다 앞선 때는 방금이다', () => {
		expect(agoText(5000, 0)).toBe('방금');
	});
});

describe('거르기', () => {
	it('제목과 id 를 대소문자 가리지 않고 거른다', () => {
		expect(filterList(LIST, DeckQuery.of('무늬')).decks.map((d) => d.id)).toEqual(['rule-pattern']);
		expect(filterList(LIST, DeckQuery.of('QUARTER')).decks.map((d) => d.id)).toEqual(['quarterly']);
		expect(filterList(LIST, DeckQuery.of('review')).decks.map((d) => d.id)).toEqual(['quarterly']);
		expect(filterList(LIST, DeckQuery.of('Rule-Pat')).decks.map((d) => d.id)).toEqual(['rule-pattern']);
	});

	it('앞뒤 공백을 떼고 거르며, 공백만 있으면 거르지 않는다', () => {
		expect(filterList(LIST, DeckQuery.of('  무늬 ')).decks.map((d) => d.id)).toEqual(['rule-pattern']);
		expect(filterList(LIST, DeckQuery.of('   '))).toEqual(LIST);
		expect(filterList(LIST, DeckQuery.of(null))).toEqual(LIST);
		expect(DeckQuery.of('   ').active).toBe(false);
		expect(DeckQuery.of(' a ').active).toBe(true);
	});

	it('큰따옴표로 감싼 글은 id 가 그 글과 똑같은 덱의 것만 남긴다', () => {
		const exact = DeckQuery.of(' "Talk" ');
		expect(exact.active).toBe(true);
		expect(exact.text).toBe(' "Talk" ');
		expect(exact.hits('talk', '봄 학회', '발표')).toBe(true);
		expect(exact.hits('talk-copy', '발표')).toBe(false);
		// 다른 덱의 이름이나 제목이 이 id 와 같아도 그 덱의 것이 아니다
		expect(exact.hits('other', 'Talk', 'talk')).toBe(false);
		expect(filterList(LIST, DeckQuery.of('"quarter"')).decks).toEqual([]);
		expect(filterList(LIST, DeckQuery.of('"quarterly"')).decks.map((d) => d.id)).toEqual(['quarterly']);
		// 아직 닫지 않았거나 안이 빈 따옴표는 글자 그대로 찾는다
		expect(DeckQuery.of('"talk').hits('talk')).toBe(false);
		expect(DeckQuery.of('"').hits('talk', '"봄" 발표')).toBe(true);
		expect(DeckQuery.of('""').hits('talk', '봄 발표')).toBe(false);
	});

	it('덱 하나의 것만 여는 글은 그 id 로만 맞는다', () => {
		const only = DeckQuery.of(DeckQuery.ofDeck('talk'));
		expect(['talk', 'talk-copy', 'my-talk'].filter((id) => only.hits(id))).toEqual(['talk']);
	});

	it('띄어 쓴 낱말은 차례와 자리를 가리지 않고 모두 있어야 맞는다', () => {
		const query = DeckQuery.of('2026  무늬 작은');
		expect(query.hits('작은 무늬의 규칙', 'talk-2026')).toBe(true);
		expect(query.hits('작은 무늬의 규칙', 'talk')).toBe(false);
		expect(DeckQuery.of('무늬').hits('작은 무늬의 규칙')).toBe(true);
	});

	it('읽지 못한 덱은 id 로 거른다', () => {
		expect(filterList(LIST, DeckQuery.of('broken'))).toEqual({ decks: [], unreadable: LIST.unreadable });
		// 읽지 못한 덱의 오류 글은 거르는 대상이 아니다
		expect(filterList(LIST, DeckQuery.of('deck-shape'))).toEqual({ decks: [], unreadable: [] });
		expect(filterList(LIST, DeckQuery.of('deck')).unreadable.map((d) => d.id)).toEqual(['broken-deck']);
	});

	it('거르개의 글은 친 그대로 입력 칸에 돌려준다', () => {
		expect(DeckQuery.of('  무늬 ').text).toBe('  무늬 ');
		expect(DeckQuery.of(null).text).toBe('');
	});
});

describe('지우는 덱 빼기', () => {
	it('읽은 덱과 읽지 못한 덱에서 모두 빼고, 개수도 그만큼 준다', () => {
		const shown = withoutHidden(LIST, (id) => id === 'quarterly' || id === 'broken-deck');
		expect(shown).toEqual({ decks: [LIST.decks[0]], unreadable: [] });
		expect(countText(shown, shown, DeckQuery.of(null))).toBe('덱 1개');
		expect(withoutHidden({ generation: 'one', ...LIST }, () => false)).toEqual({ generation: 'one', ...LIST });
	});
});

describe('덱 수 문장', () => {
	it('거르지 않을 때는 덱 N개, 거를 때는 N개 가운데 M개다. 읽지 못한 덱도 센다', () => {
		expect(countText(LIST, LIST, DeckQuery.of(null))).toBe('덱 3개');
		expect(countText(LIST, LIST, DeckQuery.of('  '))).toBe('덱 3개');
		expect(countText(LIST, filterList(LIST, DeckQuery.of('무늬')), DeckQuery.of('무늬'))).toBe('3개 가운데 1개');
		expect(countText(LIST, filterList(LIST, DeckQuery.of('없는 글')), DeckQuery.of('없는 글'))).toBe('3개 가운데 0개');
		const empty = { decks: [], unreadable: [] };
		expect(countText(empty, empty, DeckQuery.of(null))).toBe('덱 0개');
	});
});

describe('화면 비율', () => {
	it('덱 설정과 같은 말로 적는다', () => {
		expect(canvasText({ w: 1280, h: 720 })).toBe('16:9');
		expect(canvasText({ w: 1280, h: 800 })).toBe('16:10');
	});
});

describe('목록 JSON 읽기', () => {
	it('맞는 꼴의 목록을 읽는다. 모르는 열쇠는 버린다', () => {
		expect(readDeckList(LIST)).toEqual(LIST);
		expect(readDeckList({ decks: [], unreadable: [] })).toEqual({ decks: [], unreadable: [] });
		const extra = { ...LIST, later: true, decks: LIST.decks.map((d) => ({ ...d, thumbnail: 'x.png' })) };
		expect(readDeckList(extra)).toEqual(LIST);
	});

	it('태그는 덱을 읽은 답의 ETag와 같은 꼴만 받고, 틀리면 그 덱의 태그만 버린다', () => {
		const tag = '"' + 'a'.repeat(64) + '"';
		const [first, second] = LIST.decks;
		expect(readDeckList({ decks: [{ ...first, tag }, second], unreadable: [] })).toEqual({ decks: [{ ...first, tag }, second], unreadable: [] });
		for (const wrong of [null, 1, '', 'a'.repeat(64), 'W/' + tag, tag.toUpperCase(), tag + ' ']) {
			const list = readDeckList({ decks: [{ ...first, tag: wrong }, { ...second, tag }], unreadable: [] });
			expect(list?.decks, JSON.stringify(wrong)).toEqual([first, { ...second, tag }]);
		}
	});

	it('고친 때는 날짜로 적을 수 있는 정수만 받고, 틀리면 그 덱의 때만 버린다', () => {
		const [first, second] = LIST.decks;
		expect(readDeckList({ decks: [{ ...first, edited: 1_700_000_000_000 }], unreadable: [] })?.decks).toEqual([{ ...first, edited: 1_700_000_000_000 }]);
		for (const wrong of [null, '어제', -1, 1.5, 1e18]) {
			const list = readDeckList({ decks: [{ ...first, edited: wrong }, { ...second, edited: 7 }], unreadable: [] });
			expect(list?.decks, String(wrong)).toEqual([first, { ...second, edited: 7 }]);
		}
	});

	it('구간 수가 없거나 정수가 아니거나 음수인 덱이 있으면 꼴이 틀린 것이다', () => {
		const [first] = LIST.decks;
		if (first === undefined) throw new Error('덱이 없다');
		const without = { id: first.id, title: first.title, canvas: first.canvas, theme: first.theme, warnings: first.warnings };
		for (const deck of [without, { ...first, segmentCount: 1.5 }, { ...first, segmentCount: -1 }, { ...first, segmentCount: '4' }]) {
			expect(readDeckList({ decks: [deck], unreadable: [] }), JSON.stringify(deck)).toBeNull();
		}
	});

	it('꼴이 틀린 목록은 null 이다', () => {
		for (const raw of [
			null,
			'decks',
			[],
			{},
			{ decks: [] },
			{ unreadable: [] },
			{ decks: [{ id: 'a' }], unreadable: [] },
			{ decks: [], unreadable: [{ id: 'a' }] },
			{ decks: [], unreadable: [{ id: 'a', errors: [{ rule: 'x' }] }] },
			{ decks: [{ ...LIST.decks[0], canvas: { w: 1920, h: 1080 } }], unreadable: [] },
			{ decks: [{ ...LIST.decks[0], warnings: null }], unreadable: [] }
		]) {
			expect(readDeckList(raw), JSON.stringify(raw)).toBeNull();
		}
	});
});

describe('빌드 알림 읽기', () => {
	it('성공한 빌드 알림에서 세대 id 를 읽는다. 다른 칸은 보지 않는다', () => {
		expect(readBuildGeneration(JSON.stringify({ ok: true, generation: '0123456789abcdef', themeErrors: [] }))).toBe('0123456789abcdef');
		expect(readBuildGeneration(JSON.stringify({ ok: true, generation: 'abc' }))).toBe('abc');
	});

	it('실패한 빌드, 꼴이 틀린 알림, JSON 이 아닌 글은 null 이다', () => {
		expect(readBuildGeneration(JSON.stringify({ ok: false, errors: [{ rule: 'compile-failed', scene: null, message: 'x' }] }))).toBeNull();
		expect(readBuildGeneration(JSON.stringify({ ok: true }))).toBeNull();
		expect(readBuildGeneration(JSON.stringify({ ok: true, generation: 5 }))).toBeNull();
		expect(readBuildGeneration(JSON.stringify({ generation: 'abc' }))).toBeNull();
		expect(readBuildGeneration('null')).toBeNull();
		expect(readBuildGeneration('{ "ok": tr')).toBeNull();
	});
});

describe('덱의 이름', () => {
	it('제목에 공백 아닌 글자가 있으면 제목이다', () => {
		expect(deckName({ id: 'demo', title: '작은 규칙이 만드는 무늬' })).toBe('작은 규칙이 만드는 무늬');
		expect(deckName({ id: 'demo', title: ' 앞뒤 공백 ' })).toBe(' 앞뒤 공백 ');
	});

	it('제목이 빈 글이면 덱 id 다', () => {
		expect(deckName({ id: 'blank-title', title: '' })).toBe('blank-title');
	});

	it('제목이 공백뿐이면 덱 id 다', () => {
		expect(deckName({ id: 'space-title', title: '   ' })).toBe('space-title');
		expect(deckName({ id: 'tab-title', title: '\t\n　' })).toBe('tab-title');
	});
});
