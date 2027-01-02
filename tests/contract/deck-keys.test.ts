// 한 판독기에서만 선택 열쇠가 늘어도 대입 검사는 통과한다. 이름을 정확히 견주고 실제 파일을 두 번 쓴다.
import { expect, expectTypeOf, it } from 'vitest';
import { deckChange, type ChangeCause as ServerCause } from '../../src/slices/content-landing/experiment-changes.wire.ts';
import { deckDifference, differenceLines, type DeckSetting } from '../../src/slices/deck-editing/deck-difference.wire.ts';
import { slideDifferences } from '../../src/slices/deck-editing/conflict-view.client.ts';
import { joinedNotice, leavesView } from '../../src/slices/deck-editing/deck-merge.client.ts';
import { readHistory, type DeckVersion } from '../../src/slices/deck-editing/history.wire.ts';
import { causeText } from '../../src/slices/deck-review/change-list.client.ts';
import { changedValues, deckValues, type ValueDeck, type ValueSegment } from '../../src/slices/deck-review/changed-values.wire.ts';
import { readChanges, readDeck, type ChangeCause, type FullDeck } from '../../src/slices/deck-review/changes.wire.ts';
import {
	applyEdit, copySegments, duplicateDeck, editorNames, formatDeck, openDeckText, type DeckJson, type EditJson, type LookJson,
	type ReadDeckJson as Edited, type SegmentJson, type TakeJson
} from '../../src/slices/deck-editing/index.ts';
import type { DeckJson as Listed } from '../../src/slices/deck-catalog/index.server.ts';
import { expandDeck, type ReadDeckJson as Played } from '../../src/slices/timeline/index.ts';

const scenes = { scenes: [] };
const look = {
	scene: 'card', sceneVersion: 1, seed: 4, props: { title: '가🌊' }, range: [0, 1], beats: [{ at: 1 }],
	enter: { kind: 'cut' }, notes: '본문', source: '출처', pageFrame: false, canvas: { w: 1280, h: 800 },
	adjust: [{ at: '/title', weight: 600 }],
	links: [
		{ at: '/title', to: { segment: 'two' } }, { at: '1/2', text: '글', tag: 'p', of: 2, to: { url: 'https://example.org' } },
		{ at: '/gone', to: { segment: 'gone' } }, { at: '/off', text: '꺼짐' }
	],
	marks: [{ at: '/title', text: '가🌊', bold: true }, { at: '/title', text: '🌊', accent: true }]
} satisfies Required<LookJson>;
const other = {
	...look, links: [{ at: '/title', to: { url: 'http://example.org' } }],
	marks: [{ at: '/gone~1field', text: ' 15분 ', nth: 2, accent: true, bold: true }]
} satisfies LookJson;
const one = { id: 'one', skip: true as const, section: 'first', ...look };
const two = { id: 'two', section: 'missing', ...other };
const deck = {
	v: 1, id: 'talk', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default', derivedFrom: 'base',
	pageFrame: true, type: { scale: 1 }, language: 'mixed', sections: [{ id: 'first', name: '처음' }],
	runs: [{ id: 'short', name: '짧게', segments: ['gone', 'one'] }], footer: { text: '맺음', date: '겨울' },
	firstPage: 3, segments: [one, two]
} satisfies Required<DeckJson>;

function roundTrip(value: DeckJson) {
	const text = formatDeck(value);
	expect(JSON.parse(text)).toEqual(value);
	const read = openDeckText({ id: value.id, text }, scenes);
	if (!read.ok) throw new Error(JSON.stringify(read.errors));
	expect(formatDeck(read.deck)).toBe(text);
	expect(expandDeck(JSON.parse(text), scenes)).not.toHaveProperty('errors');
	return read.deck;
}

function edit(value: DeckJson, op: EditJson) {
	const result = applyEdit(value, op, scenes);
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	return roundTrip(result.deck);
}

it('두 판독기와 쓰는 쪽의 덱·구간·버전 열쇠가 같다', () => {
	type Row<T extends DeckJson> = T['segments'][number];
	type Take<T extends DeckJson> = NonNullable<Row<T>['takes']>[number];
	// 쓰는 쪽의 use?: never는 이름표와 모습을 가르기 위한 타입 표기다.
	type Kept<T extends DeckJson> = Omit<Exclude<Take<T>, { use: true }>, 'use'>;
	type Keys<T extends DeckJson> = [
		keyof T, keyof Row<T>, keyof Kept<T>, keyof Extract<Take<T>, { use: true }>,
		keyof NonNullable<Row<T>['marks']>[number], keyof NonNullable<Row<T>['links']>[number]
	];
	expectTypeOf<Keys<Listed>>().toEqualTypeOf<Keys<DeckJson>>();
	expectTypeOf<Keys<Edited>>().toEqualTypeOf<Keys<DeckJson>>();
	expectTypeOf<Keys<Played>>().toEqualTypeOf<Keys<DeckJson>>();
	const takes: TakeJson[] = [{ id: 'now', name: '지금', use: true }, { id: 'old', name: '그때', ...other }];
	const original = roundTrip({ ...deck, segments: [{ ...one, takes }, two] });
	expect(duplicateDeck(original, 'copy', scenes)).toMatchObject({ ok: true, deck: { ...original, id: 'copy', title: '발표 사본', derivedFrom: 'talk' } });
	const plain: SegmentJson = { id: one.id, scene: one.scene, sceneVersion: 1, seed: 4, props: one.props, beats: one.beats };
	const base: DeckJson = { v: 1, id: deck.id, title: deck.title, canvas: deck.canvas, theme: deck.theme, segments: [plain] };
	const play = (value: DeckJson) => expandDeck(JSON.parse(formatDeck(value)), scenes);
	const grouped = edit(base, { kind: 'groupSection', id: 'part', name: '도입', ids: [plain.id] });
	expect(play(grouped)).toEqual(play(base));
	expect(play(edit(grouped, { kind: 'ungroupSection', id: 'part' }))).toEqual(play(base));
	const before = play(base);
	if ('errors' in before) throw new Error(JSON.stringify(before.errors));
	expect(play({ ...base, language: 'ko', firstPage: 2, segments: [{ ...plain, marks: look.marks, links: look.links }] }))
		.toEqual({ ...before, firstPage: 2, segments: [{ ...before.segments[0], links: look.links, marks: look.marks }] });
});

it('노트·테마 수정과 이동, 버전 남기기·전환·삭제와 구간 합치기 뒤에도 제 모습과 구역을 따른다', () => {
	expect(edit(deck, { kind: 'setDeck', theme: 'night' })).toEqual({ ...deck, theme: 'night' });
	expect(edit(deck, { kind: 'setNotes', id: 'one', notes: '새 글' })).toEqual({ ...deck, segments: [{ ...one, notes: '새 글' }, two] });
	expect(edit(deck, { kind: 'move', ids: ['one'], index: 1 })).toEqual({ ...deck, segments: [two, one] });
	const made = '2026-12-30';
	const kept = edit(deck, { kind: 'keepTake', id: 'one', kept: 'old', made, commit: null });
	expect(kept.segments[0].takes?.[0]).toMatchObject(look);
	const merged = edit(deck, { kind: 'mergeTakes', id: 'one', ids: ['two'], made, commit: null });
	const code = { drawn: { card: 'card' }, commit: null };
	const switched = edit(merged, { kind: 'useTake', id: 'one', take: 'two', ...code });
	expect(switched.segments[0]).toMatchObject({ ...one, ...other });
	expect(switched.segments[0].takes?.[0]).toMatchObject(look);
	const removed = edit(switched, { kind: 'removeTake', gone: [{ segment: 'one', take: 'two' }], next: [{ segment: 'one', take: 'one' }], ...code });
	expect(removed).toEqual({ ...deck, segments: [one] });
	const split = edit(merged, { kind: 'splitTake', id: 'one', take: 'two', newId: 'two', drawn: code.drawn });
	expect(split.segments).toEqual([one, { ...two, skip: true, section: 'first' }]);
});

it('같은 덱 복제는 원래 참조를 지키고 다른 덱에는 함께 보낸 구간을 새 id로 연결한다', () => {
	const copy = copySegments(deck, ['one', 'two']);
	if (!copy.ok) throw new Error('복사 실패');
	const op: EditJson = { kind: 'duplicate', clip: copy.clip, index: 0, ids: ['a', 'b'], parts: [] };
	const paste = (into: DeckJson) => edit(into, op).segments.slice(0, 2);
	expect(paste(deck)).toEqual([{ ...one, id: 'a' }, { ...two, id: 'b' }]);
	expect(paste({ ...deck, id: 'elsewhere' })).toEqual([
		{ ...one, id: 'a', links: [{ at: '/title', to: { segment: 'b' } }, look.links[1], { at: '/gone' }, look.links[3]] },
		{ ...other, id: 'b' }
	]);
});

it('새 열쇠의 잘못된 값은 두 판독기가 같은 자리에서 거절한다', () => {
	const mark = look.marks[0];
	const section = deck.sections[0];
	const run = deck.runs[0];
	const to = { segment: 'one' };
	const invalid = [
		{ language: 'fr' }, { sections: [] }, { sections: [section, section] }, { sections: [{ id: '', name: '글' }] },
		{ runs: [] }, { runs: [run, run] }, { runs: [{ ...run, segments: ['one', 'one'] }] }, { runs: [{ ...run, segments: [] }] },
		{ footer: {} }, { footer: { date: ' ' } }, { firstPage: 0 }, { firstPage: 1.2 },
		...[
			{ skip: false }, { skip: 'true' }, { skip: null }, { skip: 1 }, { takes: [{ id: 'a', name: '글', use: true }, { ...other, id: 'b', name: '옛 글', skip: true }] },
			{ section: '' }, { links: [] }, { links: [{ at: '1', to }] }, { links: [{ at: '/x', tag: 'p', to }] },
			{ links: [{ to }] }, { links: [{ at: '/title', to }, { at: '/title' }] },
			{ links: [{ at: '/title', to: { ...to, url: 'http://example.org' } }] }, { links: [{ at: '/title', to: {} }] }, { links: [{ at: '/title', to: { segment: '' } }] },
			...[ 'file:///x', 'javascript:alert(1)', 'data:,x', '/x', 'https://', 'mailto:reader', ' https://a.test', 'http://a.test ' ].map((url) => ({ links: [{ at: '/title', to: { url } }] })),
			{ marks: [] }, { marks: [mark, mark] }, { marks: [{ ...mark, at: '1' }] }, ...['', '  ', null].map((text) => ({ marks: [{ ...mark, text }] })),
			...[0, 1, 2.5, '2'].map((nth) => ({ marks: [{ ...mark, nth }] })),
			{ marks: [{ ...mark, bold: false }] }, { marks: [{ at: '/x', text: '글' }] }, { marks: [{ at: '/x', start: 0, end: 1, bold: true }] },
			{ marks: [{ ...mark, nth: 2 }, { at: mark.at, text: mark.text, nth: 2, accent: true }] },
			{ takes: [{ id: 'a', name: '글', use: true }, { ...two, name: '둘' }] }
		].map((change) => ({ segments: [{ ...one, ...change }] }))
	];
	for (const change of invalid) {
		const raw = JSON.parse(JSON.stringify({ ...deck, ...change }));
		const read = openDeckText({ id: deck.id, text: JSON.stringify(raw) }, scenes);
		const plan = expandDeck(raw, scenes);
		if (read.ok || !('errors' in plan)) throw new Error(JSON.stringify(change));
		expect(plan.errors).toEqual(read.errors);
	}
});

it('모르는 열쇠와 아는 열쇠의 잘못된 값을 구별하고 원본을 건드리지 않는다', () => {
	for (const [value, unknown] of [
		[{ ...deck, segments: [{ ...one, futureSlide: true }] }, true],
		[{ ...deck, segments: [{ ...one, links: [{ at: '/title', to: { segment: 'two', future: true } }] }] }, true],
		[{ ...deck, segments: [{ ...one, links: [{ at: '/title', to: { segment: 'two', url: 'https://example.org' } }] }] }, false],
		[{ ...deck, firstPage: 0 }, false]
	] as const) {
		const text = JSON.stringify(value);
		const read = openDeckText({ id: deck.id, text }, scenes);
		const plan = expandDeck(JSON.parse(text), scenes);
		if (read.ok || !('errors' in plan)) throw new Error(text);
		expect(plan.errors).toEqual(read.errors);
		expect(read.errors[0].message.includes('업데이트')).toBe(unknown);
		expect(JSON.stringify(value)).toBe(text);
	}
});

it('글이 겹치거나 사라져도 강조의 공백과 차례를 보존한다', () => {
	const marks = [...look.marks, { ...look.marks[0], nth: 2 }, { ...look.marks[0], at: '/other' }, ...other.marks];
	for (const title of ['가🌊', '더한 글', '']) {
		expect(roundTrip({ ...deck, segments: [{ ...one, props: { title }, marks }] }).segments[0].marks).toEqual(marks);
	}
});

const reach = { now: new Set<string>(), next: new Set<string>() };
function compare(base: DeckJson, next: DeckJson) {
	return deckChange({ id: base.id, files: { base: true, now: true, next: true }, base, now: base, next },
		{ scenes: reach, themes: reach }, deckDifference);
}

it('덱 설정을 하나씩 바꾸면 저장·이력·합치기·실험 비교에서 모두 알아본다', () => {
	type Key = Exclude<keyof DeckJson, 'id' | 'v' | 'segments'>;
	expectTypeOf<DeckSetting>().toEqualTypeOf<Key>();
	expectTypeOf<NonNullable<DeckVersion['difference']>['settings'][number]>().toEqualTypeOf<Key>();
	expectTypeOf<keyof ValueDeck>().toEqualTypeOf<Key>();
	expectTypeOf<Exclude<keyof FullDeck, 'segments'>>().toEqualTypeOf<Key>();
	const fields = { ...deck, title: '처음', canvas: { w: 1280, h: 800 }, theme: 'night' };
	const base: DeckJson = { id: deck.id, v: 1, title: deck.title, canvas: deck.canvas, theme: deck.theme, segments: [one] };
	const names = {
		title: '덱 제목', canvas: '화면 비율', theme: '테마', derivedFrom: '원본 덱', pageFrame: '쪽 번호와 출처 표시', type: '덱 전체 글자',
		language: '언어', sections: '구역', runs: '발표 구성', footer: '바닥글', firstPage: '첫 쪽 번호'
	} satisfies Record<Key, string>;
	for (const [key, name] of Object.entries(names)) {
		const next = { ...base, [key]: Reflect.get(fields, key) };
		const diff = deckDifference(base, next);
		expect(diff.settings, key).toEqual([key]);
		expect(differenceLines(diff, String).settings).toBe(name);
		expect(joinedNotice(base, next, String)).toContain(name);
		const version = { commit: 'a'.repeat(40), tag: '', at: 1, from: 1, count: 1, kind: 'save', difference: diff };
		expect(readHistory({ versions: [version], more: null })?.versions[0].difference).toEqual(diff);
		expect(compare(base, next)?.settings).toEqual([key]);
		if (['language', 'sections', 'runs', 'footer', 'firstPage'].includes(key)) expect(leavesView(base, next, 'one')).toBe(true);
	}
});

it('실험 비교가 새 설정의 앞뒤 값을 읽어 표시한다', () => {
	const keys = ['language', 'sections', 'runs', 'footer', 'firstPage'];
	const next = readDeck(deck);
	if (!next) throw new Error('비교용 덱을 읽지 못했다');
	const before = { title: deck.title, theme: deck.theme, canvas: deck.canvas };
	expect(deckValues(before, next, keys, editorNames, String).map(({ after }) => after)).toEqual(['혼합', '처음', '짧게', '맺음 · 겨울', '3']);
});

it('구간 열쇠마다 실험의 변경 까닭이 있고 화면이 모두 읽는다', () => {
	expectTypeOf<ChangeCause>().toEqualTypeOf<ServerCause>();
	expectTypeOf<keyof ValueSegment>().toEqualTypeOf<keyof SegmentJson>();
	const changes = {
		...look, skip: true, section: 'first', part: 'p', take: 'old', takes: [{ id: 'now', name: '지금', use: true }, { id: 'old', name: '그때', ...other }]
	} satisfies Required<Omit<SegmentJson, 'id'>>;
	const base = { ...deck, segments: [{ id: 'one', scene: 'title', sceneVersion: 2, seed: 5, props: {}, beats: [] }] };
	for (const [key, value] of Object.entries(changes)) {
		const found = compare(base, { ...base, segments: [{ ...base.segments[0], [key]: value }] });
		expect(found?.segments[0].causes, key).toHaveLength(1);
		const read = readChanges({
			live: '', head: '', base: '', tag: '', owner: 'files', built: { now: '', next: '' }, blocks: [], decks: [found], outside: [],
			files: [], setup: []
		});
		const change = read?.decks[0].segments[0];
		if (!change) throw new Error(key);
		const label = new Map([['skip', '발표 제외'], ['section', '구역'], ['links', '링크'], ['marks', '글 강조']]).get(key);
		if (label) {
			expect(causeText(change)).toBe('바뀐 슬라이드 · ' + label);
			expect(changedValues(change, [], editorNames)).toMatchObject([{ label, after: expect.any(String) }]);
		}
	}
});

it('합치기에서 구역과 링크, 강조를 각각 한국어로 구별한다', () => {
	const from = { id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: {}, beats: [] };
	const to = { ...from, section: 'first', links: [{ at: '/title', to: { segment: 'two' } }], marks: [{ at: '/title', text: '글', nth: 2, bold: true as const, accent: true as const }] };
	const rows = slideDifferences(from, to, []);
	expect(rows.map(({ name }) => name)).toEqual([
		'링크 1 · 위치', '링크 1 · 대상 · 슬라이드', '글 강조 1 · 위치', '글 강조 1 · 글', '글 강조 1 · 차례', '글 강조 1 · 굵게', '글 강조 1 · 강조색', '구역'
	]);
});

it('출발 장만 보내면 자리를 남기고 링크를 끈다. 비교에서는 대상 없음을 알린다', () => {
	const copy = copySegments(deck, ['one']);
	if (!copy.ok) throw new Error('복사 실패');
	const next = edit({ ...deck, id: 'elsewhere' }, { kind: 'duplicate', clip: copy.clip, index: 0, ids: ['new'], parts: [] });
	expect(next.segments[0].links).toEqual([{ at: '/title' }, look.links[1], { at: '/gone' }, look.links[3]]);
	const now = { number: 1, segment: one };
	const change = { now, next: { number: 1, segment: next.segments[0] }, moved: false, both: false, causes: ['links'] };
	expect(changedValues(change, [], editorNames)[0].after).toContain('/title → 대상 없음');
});

it('글·태그·형제 수가 다른 링크는 한 자리에도 함께 보존한다', () => {
	const link = { at: '1', tag: 'p', text: '글', of: 2 };
	const links = [link, { ...link, text: '다른 글' }, { ...link, tag: 'li' }, { ...link, of: 3 }];
	const value = roundTrip({ ...deck, segments: [{ ...one, links }] });
	expect(edit(value, { kind: 'setProps', id: 'one', props: { title: '다른 제목' } }).segments[0].links).toEqual(links);
});
