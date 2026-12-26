import { describe, expect, it } from 'vitest';
import { DeckQuery, ListForm } from './list-view.values.ts';
import { canvasText, countText, deckName, filterList, readBuildGeneration, readDeckList, withoutHidden, type DeckListJson } from './list.wire.ts';

const issue = (rule: string): { rule: string; path: string; message: string } => ({ rule, path: '', message: `${rule} 의 글` });

const LIST: DeckListJson = {
	decks: [
		{ id: 'rule-pattern', title: '작은 규칙이 만드는 무늬', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 4, warnings: [] },
		{ id: 'quarterly', title: 'Quarterly Review', canvas: { w: 1280, h: 800 }, theme: 'brand', segmentCount: 0, warnings: [issue('unknown-scene')] }
	],
	unreadable: [{ id: 'broken-deck', errors: [issue('deck-shape')] }]
};

describe('목록의 꼴', () => {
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
