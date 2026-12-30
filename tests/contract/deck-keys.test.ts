// 한 판독기에서만 선택 열쇠가 늘어도 대입 검사는 통과한다. 이름을 정확히 견주고 실제 파일을 두 번 쓴다.
import { expect, expectTypeOf, it } from 'vitest';
import {
	applyEdit, copySegments, duplicateDeck, formatDeck, openDeckText, type DeckJson, type EditJson, type LookJson,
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
		{ to: { segment: 'gone' } }, { text: '편지', to: { url: 'mailto:reader' } }
	],
	marks: [{ at: '/title', text: '가🌊', bold: true }, { at: '/title', text: '🌊', accent: true }]
} satisfies Required<LookJson>;
const other = {
	...look, links: [{ to: { url: 'http://example.org' } }],
	marks: [{ at: '/gone~1field', text: ' 15분 ', nth: 2, accent: true, bold: true }]
} satisfies LookJson;
const one = { id: 'one', section: 'first', ...look };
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
	expect(play({ ...base, language: 'ko', firstPage: 2, segments: [{ ...plain, marks: look.marks, links: look.links }] })).toEqual(play(base));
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
	expect(split.segments).toEqual([one, { ...two, section: 'first' }]);
});

it('같은 덱 복제는 원래 참조를 지키고 다른 덱에는 함께 보낸 구간을 새 id로 연결한다', () => {
	const copy = copySegments(deck, ['one', 'two']);
	if (!copy.ok) throw new Error('복사 실패');
	const op: EditJson = { kind: 'duplicate', clip: copy.clip, index: 0, ids: ['a', 'b'], parts: [] };
	const paste = (into: DeckJson) => edit(into, op).segments.slice(0, 2);
	expect(paste(deck)).toEqual([{ ...one, id: 'a' }, { ...two, id: 'b' }]);
	expect(paste({ ...deck, id: 'elsewhere' })).toEqual([
		{ ...one, id: 'a', links: [{ at: '/title', to: { segment: 'b' } }, look.links[1], look.links[3]] },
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
			{ section: '' }, { links: [] }, { links: [{ at: '1', to }] }, { links: [{ at: '/x', tag: 'p', to }] },
			{ links: [{ to: { ...to, url: 'http://example.org' } }] }, { links: [{ to: {} }] }, { links: [{ to: { segment: '' } }] },
			...[ 'file:///x', 'javascript:alert(1)', 'data:,x', '/x', 'https://' ].map((url) => ({ links: [{ to: { url } }] })),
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

it('발표 제외 등 모르는 열쇠와 아는 열쇠의 잘못된 값을 구별하고 원본을 건드리지 않는다', () => {
	for (const [value, unknown] of [
		[{ ...deck, segments: [{ ...one, skip: true }] }, true],
		[{ ...deck, segments: [{ ...one, links: [{ to: { segment: 'two', future: true } }] }] }, true],
		[{ ...deck, segments: [{ ...one, links: [{ to: { segment: 'two', url: 'https://example.org' } }] }] }, false],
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
